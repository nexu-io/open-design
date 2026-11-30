import type { Express } from 'express';
import type { BrowserSessionService } from '../browser-sessions.js';
import type { AuthorizeProjectRequest } from '../collab/project-request-authority.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterBrowserSessionRoutesDeps extends RouteDeps<'db' | 'http' | 'projectStore'> {
  browserSessions: BrowserSessionService;
  authorizeProjectRequest: AuthorizeProjectRequest;
}

export function registerBrowserSessionRoutes(app: Express, ctx: RegisterBrowserSessionRoutesDeps): void {
  const { db, browserSessions, authorizeProjectRequest } = ctx;
  const { getProject } = ctx.projectStore;
  const { sendApiError } = ctx.http;

  app.post('/api/projects/:id/browser-sessions', async (req, res) => {
    if (!getProject(db, req.params.id)) {
      return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    }
    if (!await authorizeProjectRequest(req, res, req.params.id, { mode: 'read' })) return;
    try {
      res.json({ browserSession: await browserSessions.create() });
    } catch (error) {
      sendApiError(
        res,
        503,
        'BROWSER_SESSION_START_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }
  });

  app.post('/api/projects/:id/browser-inspection', async (req, res) => {
    const projectId = req.params.id;
    if (!getProject(db, projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    const body = req.body ?? {};
    const tabId = typeof body.tabId === 'string' ? body.tabId : '';
    const actions = ['snapshot', 'inspect', 'hierarchy', 'accessibility', 'viewport', 'screenshot'] as const;
    const action = actions.includes(body.action) ? body.action : null;
    const selector = typeof body.selector === 'string' ? body.selector.slice(0, 1000) : undefined;
    const maxElements = typeof body.maxElements === 'number'
      ? Math.max(1, Math.min(100, Math.floor(body.maxElements)))
      : 25;
    const maxDepth = typeof body.maxDepth === 'number'
      ? Math.max(1, Math.min(8, Math.floor(body.maxDepth)))
      : 4;
    const viewportInput = body.viewport && typeof body.viewport === 'object' ? body.viewport as Record<string, unknown> : null;
    const viewport = viewportInput && Number.isFinite(Number(viewportInput.width)) && Number.isFinite(Number(viewportInput.height))
      ? {
          width: Math.max(320, Math.min(2560, Math.floor(Number(viewportInput.width)))),
          height: Math.max(480, Math.min(3000, Math.floor(Number(viewportInput.height)))),
        }
      : undefined;
    if (!tabId || !action || (action === 'inspect' && !selector) || (action === 'viewport' && !viewport)) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'tabId and valid action are required; inspect requires selector and viewport requires width/height');
    }
    if (!await authorizeProjectRequest(req, res, projectId, { mode: 'read' })) return;
    try {
      const result = await browserSessions.requestInspection({ projectId, tabId, action, ...(selector ? { selector } : {}), maxElements, maxDepth, ...(viewport ? { viewport } : {}) });
      res.json({ result });
    } catch (error) {
      sendApiError(res, 504, 'BROWSER_INSPECTION_TIMEOUT', error instanceof Error ? error.message : String(error));
    }
  });

  app.get('/api/projects/:id/browser-inspection/next', async (req, res) => {
    const projectId = req.params.id;
    if (!getProject(db, projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    if (!await authorizeProjectRequest(req, res, projectId, { mode: 'read' })) return;
    const tabId = typeof req.query.tabId === 'string' ? req.query.tabId : '';
    if (!tabId) return sendApiError(res, 400, 'BAD_REQUEST', 'tabId is required');
    res.json({ request: browserSessions.takeInspection(projectId, tabId) });
  });

  app.post('/api/projects/:id/browser-inspection/:requestId/complete', async (req, res) => {
    const projectId = req.params.id;
    if (!getProject(db, projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    if (!await authorizeProjectRequest(req, res, projectId, { mode: 'read' })) return;
    const body = req.body ?? {};
    const completed = browserSessions.completeInspection(projectId, String(body.tabId ?? ''), req.params.requestId, body.result);
    if (!completed) return sendApiError(res, 404, 'BROWSER_INSPECTION_NOT_FOUND', 'inspection request not found or expired');
    res.json({ completed: true });
  });

  app.delete('/api/projects/:id/browser-sessions/:sessionId', async (req, res) => {
    if (!getProject(db, req.params.id)) {
      return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    }
    if (!await authorizeProjectRequest(req, res, req.params.id, { mode: 'read' })) return;
    res.json({ closed: await browserSessions.close(req.params.sessionId) });
  });
}
