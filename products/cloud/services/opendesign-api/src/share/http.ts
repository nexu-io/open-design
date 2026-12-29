import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CloudError } from '../contracts/errors.js';
import { previewGuard } from '../preview-guard.js';
import { resolvePublicShareOrigin } from './origin.js';
import { actions, getPublicationStatus, managePublication, type PublicationCommand, type PublicationDependencies } from './publication.js';

export { handlePublicShareRequest } from './visitor.js';
export { resolvePublicShareOrigin, resolveShareShellOrigin, resolveShareLinkOrigin } from './origin.js';
export { getPublicationStatus, managePublication, stopPublicationOnProjectMove } from './publication.js';
export { handlePublicShareApiRequest, resolveLegacyShareRedirect } from './public-comments.js';
export { handleShareShellHostRequest, resolveShareWebDistDir } from './shell-host.js';

async function readCommand(req: IncomingMessage, projectId: string): Promise<PublicationCommand> {
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw new CloudError('INVALID_ARGUMENT', 'Expected application/json');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 16384) {
      req.resume();
      throw new CloudError('PAYLOAD_TOO_LARGE', 'Publication command too large');
    }
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!actions.includes(input?.action) || (input.versionId !== undefined &&
      (typeof input.versionId !== 'string' || !input.versionId.trim()))) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid publication command');
  }
  const workspaceId = input.workspaceId;
  if (workspaceId !== undefined && (typeof workspaceId !== 'string' || !workspaceId.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid workspaceId');
  }
  const callerRequestId = input.requestId;
  if (callerRequestId !== undefined && (typeof callerRequestId !== 'string' || !callerRequestId.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid requestId');
  }
  // Scope caller idempotency keys by projectId so global Shelf keys never collide across projects.
  const requestId = callerRequestId ? `${projectId}:${callerRequestId}` : randomUUID();
  return {
    projectId, action: input.action, versionId: input.versionId, requestId,
    ...(workspaceId !== undefined && { workspaceId }),
  };
}

// Pass a request-bound authorizeDesign after the preview-host branch. False means unrelated route.
export async function handlePublicationRequest(req: IncomingMessage, res: ServerResponse, deps: PublicationDependencies) {
  const match = /^\/api\/design\/projects\/([^/]+)\/publication$/.exec(req.url?.split('?', 1)[0] ?? '');
  if (!match) return false;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    if (previewGuard(resolvePublicShareOrigin(deps))(req.headers.host ?? '')) {
      throw new CloudError('PREVIEW_ORIGIN_ISOLATED', 'Preview origin is isolated');
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const queryWorkspaceId = url.searchParams.get('workspaceId') ?? undefined;
    const projectId = decodeURIComponent(match[1]!);
    if (req.method === 'GET') {
      res.end(JSON.stringify({ publication: await getPublicationStatus(deps, projectId, queryWorkspaceId) }));
    } else if (req.method === 'POST') {
      const command = await readCommand(req, projectId);
      res.end(JSON.stringify({
        publication: await managePublication(deps, {
          ...command,
          ...(command.workspaceId === undefined && queryWorkspaceId !== undefined && { workspaceId: queryWorkspaceId }),
        }),
      }));
    } else {
      res.setHeader('Allow', 'GET, POST');
      res.statusCode = 405;
      res.end(JSON.stringify({ error: { code: 'METHOD_NOT_ALLOWED' } }));
    }
  } catch (error) {
    const failure = error instanceof CloudError ? error :
      error instanceof SyntaxError || error instanceof URIError ?
        new CloudError('INVALID_ARGUMENT', 'Malformed request') :
        new CloudError('SERVICE_UNAVAILABLE', 'Publication unavailable');
    res.statusCode = failure.status;
    res.end(JSON.stringify(failure.toJSON()));
  }
  return true;
}
