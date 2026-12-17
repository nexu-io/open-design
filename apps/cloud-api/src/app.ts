import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import {
  handleArchiveRequest, type ArchiveDependencies, type ArchiveQuotas, type ArchiveUploadTokenStore,
} from './archive/index.js';
import { createCollabHandlers, type CatalogDeps } from './collab/index.js';
import type { AuthorizeDesign, DesignAuthContext } from './contracts/auth.js';
import { CloudError } from './contracts/errors.js';
import type { TransactionalDb } from './db/types.js';
import { handleProjectExport } from './export/http.js';
import { AuthError } from './auth/common.js';
import { authRoutes, type BrowserWorkspaceLookup } from './auth/routes.js';
import { serveWeb } from './static-web.js';
import { readiness, type Probes } from './health.js';
import { previewGuard } from './preview-guard.js';
import { handlePublicationRequest, handlePublicShareRequest } from './share/http.js';
import type { ShelfClient } from './shelf/client.js';
import { listProjectVersions, streamProjectFile } from './write/reads.js';
import { handleWriteRequest } from './write/http.js';

export interface DesignRuntime extends CatalogDeps {
  db: TransactionalDb;
  shelf: ShelfClient;
  bindAuthorize: (req: IncomingMessage, browser?: BrowserWorkspaceLookup) => AuthorizeDesign | Promise<AuthorizeDesign>;
  resolveDisplayName?: (ctx: DesignAuthContext) => string | Promise<string>;
  tokenStore?: ArchiveUploadTokenStore;
  requireUploadToken?: boolean;
  archiveStorage?: ArchiveDependencies['storage'];
  archiveQuotas?: Partial<ArchiveQuotas>;
  appPublicOrigin?: string;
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
  const header = req.headers['x-workspace-id'];
  const fromHeader = typeof header === 'string' && header.trim() ? header.trim() : undefined;
  const fromQuery = url.searchParams.get('workspaceId')?.trim() || undefined;
  const fromBody = body && typeof body === 'object' && !Array.isArray(body) &&
    typeof (body as Record<string, unknown>).workspaceId === 'string' &&
    ((body as Record<string, unknown>).workspaceId as string).trim()
    ? ((body as Record<string, unknown>).workspaceId as string).trim()
    : undefined;
  const workspaceId = fromBody ?? fromQuery ?? fromHeader;
  if (!workspaceId) throw new CloudError('INVALID_ARGUMENT', 'workspaceId is required');
  return workspaceId;
}

async function dispatchCollab(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  design: DesignRuntime,
  authorize: AuthorizeDesign,
): Promise<boolean> {
  const { pathname } = url;
  const method = req.method ?? 'GET';
  const handlers = createCollabHandlers({
    db: design.db,
    authorizeDesign: authorize,
    shelf: design.shelf,
    ...(design.loadTemplates && { loadTemplates: design.loadTemplates }),
    ...(design.resolveDisplayName && { resolveDisplayName: design.resolveDisplayName }),
  });

  if (method === 'GET' && pathname === '/api/design/templates') {
    await sendWebResponse(res, await handlers.listTemplates());
    return true;
  }

  const wsProjects = /^\/api\/design\/workspaces\/([^/]+)\/projects$/.exec(pathname);
  if (wsProjects) {
    const workspaceId = decodeSegment(wsProjects[1]!);
    if (method === 'GET') {
      await sendWebResponse(res, await handlers.listWorkspaceProjects(workspaceId));
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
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

  const projectMatch = /^\/api\/design\/projects\/([^/]+)(?:\/(visibility|fork|comments)(?:\/([^/]+))?)?$/.exec(pathname);
  if (!projectMatch) return false;
  const projectId = decodeSegment(projectMatch[1]!);
  const sub = projectMatch[2];
  const commentRaw = projectMatch[3];

  if (!sub && method === 'GET' && !commentRaw) {
    const workspaceId = resolveWorkspaceId(url, req);
    await sendWebResponse(res, await handlers.getProjectDetail({ workspaceId, projectId }));
    return true;
  }
  if (sub === 'visibility' && method === 'PATCH' && !commentRaw) {
    const body = await readJsonBody(req);
    const workspaceId = resolveWorkspaceId(url, req, body);
    await sendWebResponse(res, await handlers.updateProjectVisibility({ workspaceId, projectId }, body));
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
  auth = process.env.AUTH_MODE === 'oidc' ? authRoutes(process.env) : undefined,
) {
  const design = typeof designOrWebDir === 'string' ? undefined : designOrWebDir;
  const webDistDir = typeof designOrWebDir === 'string' ? designOrWebDir
    : process.env.WEB_DIST_DIR ?? resolve(import.meta.dirname, '../../web/out');
  const isPreview = previewGuard(origin);
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const send = (status: number, body: object) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    };

    const path = req.url?.split('?', 1)[0] ?? '';
    const get = req.method === 'GET';
    if (get && path === '/api/health/live') {
      return send(200, { ok: true, status: 'live' });
    }
    // Preview requests terminate here before any session or main-site handler.
    if (isPreview(req.headers.host ?? '')) {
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
    if (get && path === '/api/health/ready') {
      const result = await readiness(probes);
      return send(result.ok ? 200 : 503, result);
    }
    // Header-authenticated dev browsers need the same bootstrap as OIDC browsers.
    const devBootstrap = !auth && get && process.env.AUTH_MODE === 'dev' &&
      process.env.ALLOW_INSECURE_DEV_AUTH === 'true' && req.headers['x-dev-user-id'] &&
      req.headers['x-dev-workspace-id'] && (path === '/auth/session' || path === '/api/workspace/context');
    if (design && (devBootstrap || path.startsWith('/api/design/') || path.startsWith('/api/workspaces/'))) {
      try {
        const browser = await auth?.browserWorkspace(req);
        const authorize = await design.bindAuthorize(req, browser);
        if (devBootstrap) {
          const { context } = await authorize({
            operation: 'workspace.read', workspaceId: String(req.headers['x-dev-workspace-id']),
          });
          return send(200, path === '/auth/session'
            ? { authenticated: true, mode: 'dev' }
            : { context: { workspaceId: context.workspaceId } });
        }
        const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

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
          const webRes = await handleWriteRequest({ db: design.db, authorize, shelf: design.shelf }, webReq);
          await sendWebResponse(res, webRes);
          return;
        }

        if (await dispatchCollab(req, res, url, design, authorize)) return;
        return send(404, { error: 'NOT_FOUND' });
      } catch (error) {
        if (!res.headersSent) {
          if (error instanceof AuthError) return send(error.status, { error: error.message });
          const failure = error instanceof CloudError
            ? error
            : new CloudError('SERVICE_UNAVAILABLE', 'Design service unavailable');
          return send(failure.status, failure.toJSON());
        }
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
        // Upstream and database errors may contain credentials or response bodies.
        console.error('Authentication dependency failed');
        return send(503, { error: 'AUTH_UNAVAILABLE' });
      }
    }
    try {
      const status = await serveWeb(req, res, path ?? '', webDistDir);
      if (status === 200) return;
      if (status === 400) return send(400, { error: 'BAD_REQUEST' });
      if (status === 'unavailable' && get && path === '/') {
        return send(200, { service: 'OpenDesign Cloud Fixed Test', status: 'running' });
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
      console.error('Static frontend request failed', error);
      if (res.headersSent) return res.destroy();
      return send(500, { error: 'INTERNAL_ERROR' });
    }

    send(404, { error: 'NOT_FOUND' });
  });
  server.once('close', () => {
    void auth?.close().catch(() => console.error('Session database shutdown failed'));
  });
  return server;
}
