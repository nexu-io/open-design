import type { IncomingMessage, ServerResponse } from 'node:http';
import { CloudError } from '../contracts/errors.js';
import { invalid } from './policy.js';
import {
  deleteImportedCloudProject, finalizeArchiveImport, negotiateArchiveImport, uploadArchiveBlob,
  type ArchiveDependencies, type FinalizeArchiveInput,
} from './service.js';

async function readManifest(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new CloudError('PAYLOAD_TOO_LARGE', 'Archive metadata too large');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as FinalizeArchiveInput;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return invalid('Expected a JSON object');
}

function segment(value: string) {
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return invalid('Invalid archive URL');
  }
  if (decoded === '.' || decoded === '..' || /[\\/\p{Cc}]/u.test(decoded)) invalid('Invalid archive URL');
  return decoded;
}

// The host supplies request-scoped authorization. Desktop tokens are separate from the session.
export async function handleArchiveRequest(req: IncomingMessage, res: ServerResponse, deps: ArchiveDependencies) {
  const match = /^\/api\/workspaces\/([^/]+)\/archives\/(negotiate|finalize|tokens\/revoke|blobs\/[^/]+|projects\/[^/]+)$/
    .exec(req.url?.split('?')[0] ?? '');
  if (!match) return false;
  const route = match[2]!;
  const send = (status: number, data: object) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
    return true;
  };
  try {
    const workspaceId = segment(match[1]!);
    const token = req.headers['x-archive-upload-token'];
    if (Array.isArray(token)) invalid('Expected one upload token');
    const access = { workspaceId, ...(token !== undefined && { uploadToken: token }) };
    if (req.method === 'POST' && (route === 'negotiate' || route === 'finalize')) {
      const body = await readManifest(req);
      const input = { ...body, ...access };
      return send(200, route === 'negotiate'
        ? await negotiateArchiveImport(deps, input)
        : await finalizeArchiveImport(deps, input));
    }
    if (req.method === 'PUT' && route.startsWith('blobs/')) {
      const contentType = req.headers['content-type'];
      return send(200, await uploadArchiveBlob(deps, {
        ...access, sha256: segment(route.slice(6)), body: req.iterator({ destroyOnReturn: false }),
        ...(contentType && { contentType }),
      }));
    }
    if (req.method === 'POST' && route === 'tokens/revoke') {
      const { context } = await deps.authorize({ operation: 'workspace.read', workspaceId });
      if (!token || !deps.tokenStore) throw new CloudError('UNAUTHORIZED', 'Archive upload token required');
      deps.tokenStore.verifyToken(token, context);
      deps.tokenStore.revokeToken(token);
      return send(200, { revoked: true });
    }
    if (req.method === 'DELETE' && route.startsWith('projects/')) {
      return send(200, await deleteImportedCloudProject(deps, { workspaceId, projectId: segment(route.slice(9)) }));
    }
    return false;
  } catch (error) {
    req.resume();
    const failure = error instanceof CloudError ? error : new CloudError('SERVICE_UNAVAILABLE', 'Archive service unavailable');
    return send(failure.status, failure.toJSON());
  }
}
