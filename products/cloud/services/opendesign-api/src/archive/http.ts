import type { IncomingMessage, ServerResponse } from 'node:http';
import { CloudError } from '../contracts/errors.js';
import { invalid } from './policy.js';
import {
  deleteImportedCloudProject, finalizeArchiveImport, negotiateArchiveImport, uploadArchiveBlob,
  type ArchiveDependencies, type FinalizeArchiveInput,
} from './service.js';

async function readObject<T extends object>(req: IncomingMessage, empty?: T): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new CloudError('PAYLOAD_TOO_LARGE', 'Archive metadata too large');
    chunks.push(chunk);
  }
  if (!size && empty) return empty;
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as T;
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
// Support both the canonical dual-service `/api/design/workspaces/:ws/archives/*` prefix
// (matching ALB/Ingress `/api/design/*` routing) and the legacy `/api/workspaces/:ws/archives/*` prefix.
export async function handleArchiveRequest(req: IncomingMessage, res: ServerResponse, deps: ArchiveDependencies) {
  const match = /^\/api(?:\/design)?\/workspaces\/([^/]+)\/archives\/(negotiate|finalize|tokens|tokens\/revoke|blobs\/[^/]+|projects\/[^/]+)$/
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
    if (req.method === 'POST' && route === 'tokens') {
      const { context } = await deps.authorize({ operation: 'project.create', workspaceId });
      if (!deps.tokenStore) throw new CloudError('SERVICE_UNAVAILABLE', 'Upload tokens unavailable');
      if (token !== undefined) await deps.tokenStore.verifyToken(token, context);
      const { ttlSeconds: requested = 900 } = await readObject<{ ttlSeconds?: unknown }>(req, {});
      if (typeof requested !== 'number' || !Number.isFinite(requested)) return invalid('Invalid token TTL');
      const ttlSeconds = Math.max(60, Math.min(3600, Math.trunc(requested)));
      const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
      const uploadToken = await deps.tokenStore.issueToken(context, ttlSeconds * 1000);
      return send(200, { uploadToken, expiresAt, ttlSeconds });
    }
    if (req.method === 'POST' && (route === 'negotiate' || route === 'finalize')) {
      const { sourceProjectId, files, title, entryPath, projectMode, visibility } =
        await readObject<FinalizeArchiveInput>(req);
      const input = {
        ...access, sourceProjectId, files, title,
        ...(entryPath !== undefined && { entryPath }),
        ...(projectMode !== undefined && { projectMode }),
        ...(visibility !== undefined && { visibility }),
      };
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
      await deps.tokenStore.revokeToken(token, context);
      return send(200, { revoked: true });
    }
    if (req.method === 'DELETE' && route.startsWith('projects/')) {
      return send(200, await deleteImportedCloudProject(deps, { ...access, projectId: segment(route.slice(9)) }));
    }
    return false;
  } catch (error) {
    req.resume();
    const failure = error instanceof CloudError ? error : new CloudError('SERVICE_UNAVAILABLE', 'Archive service unavailable');
    return send(failure.status, failure.toJSON());
  }
}
