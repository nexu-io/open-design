import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { jsonFile } from '../phase1-versions.ts';
import { attachmentDisposition } from '../shared/http-header.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { signScenarioBundleDownload, verifyScenarioBundleDownload } from './scenario-bundle-auth.ts';

const BUNDLE_ROUTE_RE = /^\/api\/scenarios\/bundles\/([^/]+)\/file$/;
const BUNDLE_LINK_ROUTE_RE = /^\/api\/scenarios\/bundles\/([^/]+)\/download-link$/;
const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_JSON_BODY = 64 * 1024;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.byteLength;
    if (size > MAX_JSON_BODY) throw new Error('BODY_TOO_LARGE');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown): true {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
  return true;
}

/** Browser HTTP endpoints for scenario ZIP bundles and short-lived signed download links. */
export async function scenarioHttp(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: WorkspaceStore,
): Promise<boolean> {
  const linkMatch = BUNDLE_LINK_ROUTE_RE.exec(url.pathname);
  if (linkMatch && req.method === 'POST') {
    const bundleId = linkMatch[1];
    if (!UUID_RE.test(bundleId)) return sendJson(res, 404, { error: 'BUNDLE_NOT_FOUND' });
    let requestedRunId = '';
    try {
      const body = await readJsonBody(req);
      if (typeof body.runId === 'string') requestedRunId = body.runId.trim();
    } catch {
      return sendJson(res, 400, { error: 'INVALID_BODY' });
    }
    const bundlesDir = path.join((store.workspaceStore ?? store).directory, 'scenarios', 'bundles');
    const zipPath = path.join(bundlesDir, `${bundleId}.zip`);
    let file;
    try {
      file = await open(zipPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return sendJson(res, 404, { error: 'BUNDLE_NOT_FOUND' });
      throw error;
    }
    try {
      const info = await file.stat();
      if (!info.isFile()) return sendJson(res, 404, { error: 'BUNDLE_NOT_FOUND' });
      const metadata = await jsonFile<{ filename?: string; runId?: string }>(
        path.join(bundlesDir, `${bundleId}.json`),
        {},
      );
      const runId = typeof metadata.runId === 'string' && metadata.runId ? metadata.runId : 'unknown';
      if (requestedRunId && requestedRunId !== runId) {
        return sendJson(res, 403, { error: 'RUN_BUNDLE_MISMATCH' });
      }
      const signed = signScenarioBundleDownload({ bundleId, runId, ownerScope: 'local' });
      return sendJson(res, 200, {
        bundleId,
        runId,
        filename: metadata.filename || 'workflow-bundle.zip',
        bytes: info.size,
        signedDownloadUrl: signed.signedDownloadUrl,
        expiresAt: signed.expiresAt,
        ttlSeconds: signed.ttlSeconds,
        delivery: 'signed-local',
      });
    } finally {
      await file.close();
    }
  }

  const match = BUNDLE_ROUTE_RE.exec(url.pathname);
  if (!match || !['GET', 'HEAD'].includes(req.method ?? '')) return false;

  const notFound = () => sendJson(res, 404, { error: 'BUNDLE_NOT_FOUND' });

  const bundleId = match[1];
  if (!UUID_RE.test(bundleId)) return notFound();

  const bundlesDir = path.join((store.workspaceStore ?? store).directory, 'scenarios', 'bundles');
  const zipPath = path.join(bundlesDir, `${bundleId}.zip`);
  let file;
  try {
    file = await open(zipPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return notFound();
    throw error;
  }

  try {
    const info = await file.stat();
    if (!info.isFile()) return notFound();
    const metadata = await jsonFile<{ filename: string; runId?: string }>(
      path.join(bundlesDir, `${bundleId}.json`),
      { filename: 'OpenMotion-workflow.zip' },
    );
    const expiresParam = url.searchParams.get('expires');
    const sigParam = url.searchParams.get('sig');
    const verified = verifyScenarioBundleDownload({
      bundleId,
      runId: typeof metadata.runId === 'string' && metadata.runId ? metadata.runId : 'unknown',
      ownerScope: 'local',
      expiresParam,
      sigParam,
    });
    if ('code' in verified) {
      return sendJson(res, verified.status, { error: verified.code });
    }
    const name = metadata.filename || 'OpenMotion-workflow.zip';
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': info.size,
      'Content-Disposition': attachmentDisposition(name, /^[\x20-\x7e]+$/.test(name) ? name : 'OpenMotion-workflow.zip'),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    if (req.method === 'HEAD') res.end();
    else await pipeline(file.createReadStream({ autoClose: false }), res);
  } finally {
    await file.close();
  }
  return true;
}
