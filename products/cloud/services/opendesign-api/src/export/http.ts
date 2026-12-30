import type { DesignExportCompletion } from '@open-design/contracts/analytics';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthorizeDesign } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignProjectRecord, DesignVersionRecord, ManifestFileEntry, Queryable } from '../db/types.js';
import { mapShelfErrorToCloudError, type ShelfClient } from '../shelf/client.js';
import {
  classifyDesignExportError,
  type DesignBackendMetrics,
} from '../observability/metrics.js';
import { inlineHtml } from './html.js';
import { streamZip } from './zip-stream.js';

export const CLOUD_EXPORT_FORMATS = ['html', 'zip'] as const;

type ExportTrackingResult = 'sent' | 'skipped' | 'invalid';

export interface ExportDependencies {
  workspaceId: string;
  authorizeDesign: AuthorizeDesign;
  db: Queryable;
  shelf: Pick<ShelfClient, 'listFiles' | 'readFileStream'>;
  metrics?: DesignBackendMetrics;
  trackExport?: (input: DesignExportCompletion) => ExportTrackingResult | Promise<ExportTrackingResult>;
}

// The standalone API compiles independently. Load the shared Node sender only after responding.
export async function trackExport(input: DesignExportCompletion, env?: NodeJS.ProcessEnv): Promise<ExportTrackingResult> {
  const moduleUrl = new URL('../../../../tracking/design-export-node.ts', import.meta.url);
  const { trackDesignExport }: { trackDesignExport: typeof trackExport } = await import(moduleUrl.href);
  return trackDesignExport(input, env);
}

function validatePath(path: string) {
  if (/[\\:\x00-\x1f\x7f]/.test(path) ||
      path.split('/').some(part => !part.trim() || part === '.' || part === '..')) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a relative project path');
  }
}

function disposition(title: string, format: string) {
  const name = title.replace(/[\\/:"*?<>|\x00-\x1f\x7f]/g, '_').trim() || 'project';
  const ascii = name.replace(/[^a-zA-Z0-9._ -]+/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
  return `attachment; filename="${ascii}.${format}"; filename*=UTF-8''${encoded}.${format}`;
}

async function loadProject({ db, workspaceId, authorizeDesign }: ExportDependencies, id: string) {
  const { rows: [project] } = await db.query<DesignProjectRecord>(
    'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
    [id, workspaceId],
  );
  const missing = new CloudError('PROJECT_NOT_FOUND', 'Project not found');
  if (!project || project.workspace_id !== workspaceId || project.deleted_at) throw missing;
  try {
    const { context } = await authorizeDesign({
      operation: 'project.export', workspaceId,
      project: {
        projectId: id, workspaceId, ownerMemberId: project.owner_member_id,
        visibility: project.visibility, projectMode: project.project_mode,
      },
    });
    return { project, context };
  } catch (error) {
    if (project.visibility === 'private' && error instanceof CloudError && error.status === 403) throw missing;
    throw error;
  }
}

async function versionRevision(db: Queryable, id: string, versionId: string) {
  const { rows: [version] } = await db.query<Pick<DesignVersionRecord, 'shelf_revision'>>(
    'SELECT shelf_revision FROM design_project_versions WHERE project_id = $1 AND version_id = $2',
    [id, versionId],
  );
  if (!version) throw new CloudError('VERSION_NOT_FOUND', 'Version not found');
  return version.shelf_revision;
}

// Returns false for unrelated routes so the caller can continue dispatching.
export async function handleProjectExport(req: IncomingMessage, res: ServerResponse, deps: ExportDependencies) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const match = /^\/api\/design\/projects\/([^/]+)\/export$/.exec(url.pathname);
  if (req.method !== 'GET' || !match) return false;

  const startedMs = Date.now();
  const query = url.searchParams;
  const format = query.get('format');
  let id = match[1]!;
  let actor: DesignExportCompletion['actor'];
  let scenario: string | undefined;
  let outcome: DesignExportCompletion['outcome'] = 'success';
  let exportError: CloudError | undefined;
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  const requestClosed = () => { if (!req.complete) abort(); };
  req.once('close', requestClosed);
  res.once('close', abort);
  res.setHeader('Cache-Control', 'no-store');
  let historicalRevision = false;
  let readingShelf = false;
  let metricFormat: 'html' | 'zip' | null = null;
  try {
    if (query.getAll('format').length !== 1 || (format !== 'html' && format !== 'zip')) {
      throw new CloudError('INVALID_ARGUMENT', 'Expected html or zip');
    }
    metricFormat = format;
    try { id = decodeURIComponent(id); }
    catch { throw new CloudError('INVALID_ARGUMENT', 'Invalid project ID'); }
    const { project, context } = await loadProject(deps, id);
    actor = context;
    scenario = project.scenario;
    const versionId = query.get('versionId');
    const revision = versionId === null ? project.head_revision : await versionRevision(deps.db, id, versionId);
    historicalRevision = versionId !== null || revision !== project.head_revision;
    const target = { projectId: project.shelf_project_id, revision };
    const entry = query.get('filePath') ?? project.entry_path ?? 'index.html';
    if (format === 'html') {
      validatePath(entry);
      if (!/\.html?$/i.test(entry)) throw new CloudError('INVALID_ARGUMENT', 'Expected an HTML entry');
    }

    readingShelf = true;
    const files = new Map<string, ManifestFileEntry>();
    let cursor: string | undefined;
    do {
      signal.throwIfAborted();
      const page = await deps.shelf.listFiles({ ...target, recursive: true, ...(cursor && { cursor }) });
      if (page.revision !== revision) throw new CloudError('SHELF_UNAVAILABLE', 'Unexpected manifest revision');
      for (const file of page.files) {
        validatePath(file.path);
        files.set(file.path, file);
      }
      cursor = page.nextCursor;
    } while (cursor);

    const open = async (path: string) => {
      signal.throwIfAborted();
      const result = await deps.shelf.readFileStream({ ...target, path, signal });
      if (result.status !== 'ok' || result.revision !== revision) {
        if (result.status === 'ok') await result.stream.cancel();
        throw new CloudError('SHELF_UNAVAILABLE', 'Unexpected file revision');
      }
      return result.stream;
    };
    const headers = {
      'Content-Disposition': disposition(project.title, format),
      // Prevent edge proxies (e.g. Cloudflare Email Obfuscation) from rewriting user HTML exports.
      'Cache-Control': 'private, no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
      'X-Export-Revision': revision,
      'Content-Type': format === 'html' ? 'text/html; charset=utf-8' : 'application/zip',
    };
    if (format === 'html') {
      if (!files.has(entry)) {
        throw new CloudError(project.project_mode === 'archived' ? 'INVALID_ARGUMENT' : 'NOT_FOUND',
          'HTML entry not found');
      }
      const html = await inlineHtml(entry, files, async path =>
        Buffer.from(await new Response(await open(path)).arrayBuffer()));
      res.writeHead(200, headers);
      res.end(html);
      deps.metrics?.recordDesignExport({ format, outcome: 'success', failureCode: 'none' });
    } else {
      await streamZip([...files.values()], open, async chunk => {
        signal.throwIfAborted();
        if (!res.headersSent) res.writeHead(200, headers);
        if (!res.write(chunk)) await once(res, 'drain', { signal });
      });
      res.end();
      deps.metrics?.recordDesignExport({ format, outcome: 'success', failureCode: 'none' });
    }
  } catch (error) {
    const failure = error instanceof CloudError ? error : readingShelf
      ? mapShelfErrorToCloudError(error, { historicalRevision })
      : new CloudError('SERVICE_UNAVAILABLE', 'Export unavailable');
    outcome = signal.aborted ? 'cancelled' : 'failure';
    exportError = failure;
    const classified = classifyDesignExportError(failure, {
      aborted: signal.aborted,
      headersSent: res.headersSent,
    });
    if (classified) {
      deps.metrics?.recordDesignExport({
        format: metricFormat ?? 'other',
        outcome: classified.outcome,
        failureCode: classified.failureCode,
      });
    }
    // Once a ZIP is in flight, terminate it without a misleading successful EOCD.
    if (res.headersSent || signal.aborted) res.destroy();
    else {
      res.writeHead(failure.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(failure.toJSON()));
    }
  } finally {
    req.off('close', requestClosed);
    res.off('close', abort);
    if (metricFormat) {
      const completion = {
        workId: id, actor, scenario, format: metricFormat, startedMs, finishedMs: Date.now(), outcome, error: exportError,
      };
      void Promise.resolve()
        .then(() => (deps.trackExport ?? trackExport)(completion))
        .then(result => result === 'invalid' ? 'failed' as const : result, () => 'failed' as const)
        .then(outcome => deps.metrics?.recordTrackingV2Event({ eventName: 'export_finished', outcome }))
        .catch(() => console.warn('Export tracking metric unavailable'));
    }
  }
  return true;
}
