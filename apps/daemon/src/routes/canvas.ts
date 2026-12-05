import type { Express, Request, Response } from 'express';
import type {
  CreateCanvasArtboardRequest,
  PatchCanvasArtboardRequest,
  SaveProjectCanvasRequest,
} from '@open-design/contracts';
import type { RouteDeps } from '../server-context.js';
import {
  createCanvasArtboard,
  deleteCanvasArtboard,
  getProjectCanvas,
  patchCanvasArtboard,
  saveProjectCanvas,
} from '../services/canvas-service.js';

export interface RegisterCanvasRoutesDeps
  extends RouteDeps<'db' | 'http' | 'paths' | 'projectStore' | 'projectFiles' | 'authorizeProjectRequest'> {}

export function registerCanvasRoutes(app: Express, ctx: RegisterCanvasRoutesDeps): void {
  const { db } = ctx;
  const { sendApiError, requireLocalDaemonRequest } = ctx.http;
  const { PROJECTS_DIR } = ctx.paths;
  const { getProject, touchProject } = ctx.projectStore;
  const { listFiles, resolveProjectDir } = ctx.projectFiles;
  const authorizeProjectRequest = ctx.authorizeProjectRequest;

  async function loadProjectAndDir(
    req: Request,
    res: Response,
    mode: 'read' | 'write',
  ): Promise<{ project: any; projectDir: string } | null> {
    const projectId = String(req.params.id ?? '');
    const project = getProject(db, projectId);
    if (!project) {
      sendApiError(res, 404, 'NOT_FOUND', 'project not found');
      return null;
    }
    const authOptions =
      mode === 'read'
        ? ({ mode: 'read' } as const)
        : ({ mode: 'write', capability: 'writeFiles' } as const);
    if (!await authorizeProjectRequest(req, res, project.id, authOptions)) {
      return null;
    }
    const projectDir = resolveProjectDir(PROJECTS_DIR, project.id, project.metadata);
    return { project, projectDir };
  }

  app.get('/api/projects/:id/canvas', async (req, res) => {
    const resolved = await loadProjectAndDir(req, res, 'read');
    if (!resolved) return;
    try {
      const files = await listFiles(PROJECTS_DIR, resolved.project.id, resolved.project.metadata);
      const result = await getProjectCanvas(resolved.projectDir, files, resolved.project.name);
      res.set('Cache-Control', 'no-store');
      return res.json(result);
    } catch (error) {
      return sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : 'failed to read canvas');
    }
  });

  app.put('/api/projects/:id/canvas', async (req, res) => {
    if (!requireLocalDaemonRequest(req, res)) return;
    const resolved = await loadProjectAndDir(req, res, 'write');
    if (!resolved) return;
    const body = req.body as Partial<SaveProjectCanvasRequest> | null | undefined;
    if (!body || typeof body !== 'object' || !body.manifest) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'manifest is required');
    }
    try {
      const result = await saveProjectCanvas(
        resolved.projectDir,
        {
          manifest: body.manifest,
          ...(typeof body.baseRevision === 'number' ? { baseRevision: body.baseRevision } : {}),
          ...(body.mergeStrategy === 'replace' || body.mergeStrategy === 'merge-layout'
            ? { mergeStrategy: body.mergeStrategy }
            : {}),
        },
        resolved.project.name,
      );
      touchProject?.(db, resolved.project.id);
      return res.json(result);
    } catch (error) {
      return sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : 'failed to save canvas');
    }
  });

  app.post('/api/projects/:id/canvas/artboards', async (req, res) => {
    if (!requireLocalDaemonRequest(req, res)) return;
    const resolved = await loadProjectAndDir(req, res, 'write');
    if (!resolved) return;
    const body = req.body as Partial<CreateCanvasArtboardRequest> | null | undefined;
    if (!body || typeof body !== 'object' || typeof body.title !== 'string' || !body.title.trim()) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'title is required');
    }
    const width = Number(body.width);
    const height = Number(body.height);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'positive width and height are required');
    }
    try {
      const files = await listFiles(PROJECTS_DIR, resolved.project.id, resolved.project.metadata);
      const createReq: CreateCanvasArtboardRequest = {
        title: body.title.trim(),
        width,
        height,
        ...(typeof body.pageId === 'string' ? { pageId: body.pageId } : {}),
        ...(typeof body.id === 'string' ? { id: body.id } : {}),
        ...(typeof body.file === 'string' ? { file: body.file } : {}),
        ...(typeof body.x === 'number' ? { x: body.x } : {}),
        ...(typeof body.y === 'number' ? { y: body.y } : {}),
        ...(typeof body.preset === 'string' ? { preset: body.preset } : {}),
        ...(typeof body.html === 'string' ? { html: body.html } : {}),
      };
      const result = await createCanvasArtboard(
        resolved.projectDir,
        createReq,
        files,
        resolved.project.name,
      );
      touchProject?.(db, resolved.project.id);
      return res.status(201).json(result);
    } catch (error) {
      return sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : 'failed to create artboard');
    }
  });

  app.patch('/api/projects/:id/canvas/artboards/:artboardId', async (req, res) => {
    if (!requireLocalDaemonRequest(req, res)) return;
    const resolved = await loadProjectAndDir(req, res, 'write');
    if (!resolved) return;
    const artboardId = String(req.params.artboardId ?? '');
    if (!artboardId) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'artboardId is required');
    }
    const body = (req.body ?? {}) as PatchCanvasArtboardRequest;
    try {
      const files = await listFiles(PROJECTS_DIR, resolved.project.id, resolved.project.metadata);
      const result = await patchCanvasArtboard(
        resolved.projectDir,
        artboardId,
        body,
        files,
        resolved.project.name,
      );
      if (!result) {
        return sendApiError(res, 404, 'NOT_FOUND', 'artboard not found');
      }
      touchProject?.(db, resolved.project.id);
      return res.json(result);
    } catch (error) {
      return sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : 'failed to update artboard');
    }
  });

  app.delete('/api/projects/:id/canvas/artboards/:artboardId', async (req, res) => {
    if (!requireLocalDaemonRequest(req, res)) return;
    const resolved = await loadProjectAndDir(req, res, 'write');
    if (!resolved) return;
    const artboardId = String(req.params.artboardId ?? '');
    if (!artboardId) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'artboardId is required');
    }
    const deleteFile = req.query.deleteFile === '1' || req.query.deleteFile === 'true';
    try {
      const files = await listFiles(PROJECTS_DIR, resolved.project.id, resolved.project.metadata);
      const result = await deleteCanvasArtboard(
        resolved.projectDir,
        artboardId,
        { deleteFile },
        files,
        resolved.project.name,
      );
      if (!result) {
        return sendApiError(res, 404, 'NOT_FOUND', 'artboard not found');
      }
      touchProject?.(db, resolved.project.id);
      return res.json(result);
    } catch (error) {
      return sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : 'failed to delete artboard');
    }
  });
}
