import { IncomingMessage } from 'node:http';
import type { DesignMcpErrorCode, DesignMcpFailure, DesignMcpScopes, DesignMcpToken } from '@open-design/contracts';
import type { DesignRuntime } from '../app.js';
import { CloudError } from '../contracts/errors.js';
import { ExternalMcpError } from '../contracts/external-mcp.js';
import { AuthError } from './common.js';
import { DesignAccessError, validId } from './design-authorize.js';
import type { McpManagerContext } from './mcp-credentials.js';
import type { authRoutes } from './routes.js';
import { selectedWorkspace } from './selection.js';

const status: Record<DesignMcpErrorCode, number> = {
  INVALID_ARGUMENT: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, WORKSPACE_FORBIDDEN: 403, INSUFFICIENT_SCOPE: 403,
  PROJECT_NOT_FOUND: 404, VERSION_NOT_FOUND: 404, NOT_FOUND: 404, REVISION_CONFLICT: 409, REQUEST_CONFLICT: 409,
  RECONCILIATION_REQUIRED: 409, REVISION_GC_PURGED: 410, PAYLOAD_TOO_LARGE: 413, PROJECT_BUSY: 423,
  QUOTA_EXCEEDED: 429, AUTH_UNAVAILABLE: 503, SHELF_UNAVAILABLE: 503, SERVICE_UNAVAILABLE: 503,
};

function failure(cause: unknown): DesignMcpFailure {
  const external = cause instanceof ExternalMcpError ? cause.failure.error : undefined;
  const raw = cause instanceof AuthError
    ? cause.status === 401 ? 'UNAUTHORIZED' : cause.status === 403 ? 'FORBIDDEN' : 'AUTH_UNAVAILABLE'
    : external?.code ?? (cause instanceof DesignAccessError || cause instanceof CloudError ? cause.code : null);
  const code = raw === 'CONFLICT' ? 'RECONCILIATION_REQUIRED'
    : raw && Object.hasOwn(status, raw) ? raw as DesignMcpErrorCode : 'SERVICE_UNAVAILABLE';
  const retryable = code === 'PROJECT_BUSY' || (code === 'QUOTA_EXCEEDED' && external?.retryable !== false) ||
    (status[code] === 503 && external?.retryable === true);
  const delay = external?.retryAfterMs ?? (cause instanceof CloudError ? cause.details?.retryAfterMs : undefined);
  return { error: {
    code, message: code.replaceAll('_', ' ').toLowerCase(), retryable,
    ...(retryable && typeof delay === 'number' && Number.isSafeInteger(delay) && delay >= 0 && { retryAfterMs: delay }),
  } };
}

export function allowsMcpManagement(design: DesignRuntime, workspaceId: string, projectId: string) {
  return !!design.appPublicOrigin && !!design.integration?.mcpCredentials &&
    design.mcp?.allowsProject?.(workspaceId, projectId) === true;
}

function invalid(): never {
  throw new CloudError('INVALID_ARGUMENT', 'Invalid token request');
}

function segment(raw: string) {
  let id: string;
  try { id = decodeURIComponent(raw); } catch { return invalid(); }
  if (!validId(id) || /[\\/]/.test(id) || Buffer.byteLength(id) > 256) invalid();
  return id;
}

function metadata({ credentialId, projectId, workspaceId, scopes, createdAt, expiresAt, revokedAt }: DesignMcpToken) {
  return { credentialId, projectId, workspaceId, scopes, createdAt, expiresAt, revokedAt };
}

interface Dependencies {
  design: DesignRuntime;
  auth: Pick<ReturnType<typeof authRoutes>, 'browserWorkspace' | 'requireSession'> | undefined;
  readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown>;
  send(status: number, value: object): void;
}

// Never fall through to the general API's internal-token or development authorizer.
export async function dispatchMcpManagement(req: IncomingMessage, url: URL,
  { design, auth, readJsonBody, send }: Dependencies): Promise<boolean> {
  const match = /^\/api\/design\/projects\/([^/]+)\/mcp-tokens(?:\/([^/]+))?$/.exec(url.pathname);
  if (!match) return false;
  const service = design.integration?.mcpCredentials;
  const { appPublicOrigin } = design;
  if (!auth || !appPublicOrigin || !service || !design.mcp?.allowsProject) {
    send(404, { error: 'NOT_FOUND' });
    return true;
  }
  try {
    if (req.headers.authorization !== undefined || req.headers['x-internal-api-token'] !== undefined) {
      throw new CloudError('UNAUTHORIZED', 'Browser session required');
    }
    // requireSession normally checks Origin first. Authenticate just the cookie for discovery,
    // then check the full request and the same live session before any credential operation.
    const probe = new IncomingMessage(req.socket);
    probe.headers.cookie = req.headers.cookie;
    const initial = await auth.requireSession(probe);
    const projectId = segment(match[1]!);
    // This untrusted hint can only reject. Validate all selectors before using the workspace.
    const hint = req.headers['x-od-workspace-id'] ?? req.headers['x-workspace-id'] ?? url.searchParams.get('workspaceId');
    if (typeof hint !== 'string' || !allowsMcpManagement(design, hint, projectId)) {
      send(404, { error: 'NOT_FOUND' });
      return true;
    }
    const workspaceId = selectedWorkspace(req.headers, url.searchParams);
    if (!workspaceId || workspaceId !== hint) invalid();
    // The OpenGame resolver only checks mutations. Preserve the standalone Referer check on GET too.
    const origins = [new URL(appPublicOrigin).origin, ...(design.mergedOrigins ?? [])];
    const origin = req.headers.origin ?? (req.headers.referer && URL.parse(req.headers.referer)?.origin);
    if ((req.method !== 'GET' && !req.headers.origin) || (origin !== undefined && !origins.includes(origin)) ||
        (req.headers.referer !== undefined && (!origin || URL.parse(req.headers.referer)?.origin !== origin))) {
      throw new CloudError('FORBIDDEN', 'Same origin required');
    }
    const member = req.headers['x-od-workspace-member-id'];
    if (!validId(member) || member.includes(',')) invalid();
    for (const [key, value] of url.searchParams) {
      if (key === 'workspaceMemberId' && value !== member) {
        throw new CloudError('WORKSPACE_FORBIDDEN', 'Conflicting member selection');
      }
      if (key !== 'workspaceId' && key !== 'workspaceMemberId') invalid();
    }
    // Recheck the session after bounded input so a slow upload cannot extend a login.
    let scopes: DesignMcpScopes | undefined;
    if (!match[2] && req.method === 'POST') {
      if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') invalid();
      const body = await readJsonBody(req, 8192);
      selectedWorkspace(req.headers, url.searchParams, body);
      if (!body || typeof body !== 'object' || !('scopes' in body) || Object.keys(body).length !== 1) invalid();
      const requested = body.scopes;
      if (!Array.isArray(requested) || requested[0] !== 'project.read' ||
          !(requested.length === 1 || (requested.length === 2 && requested[1] === 'project.write'))) invalid();
      scopes = requested.length === 1 ? ['project.read'] : ['project.read', 'project.write'];
    } else if (req.headers['transfer-encoding'] || (req.headers['content-length'] ?? '0') !== '0' ||
        req.method !== (match[2] ? 'DELETE' : 'GET')) invalid();

    const session = await auth.requireSession(req);
    if (session.id !== initial.id || session.credentialRevision !== initial.credentialRevision) {
      throw new AuthError(401, 'UNAUTHORIZED');
    }
    const lookup = await auth.browserWorkspace(req);
    if (!lookup) throw new CloudError('UNAUTHORIZED', 'Session required');
    const ctx: McpManagerContext = {
      workspaceId,
      async browser(id) {
        const current = await lookup(id);
        if (current.authUserId !== session.authUserId || current.appUserId !== session.appUserId) {
          throw new AuthError(401, 'UNAUTHORIZED');
        }
        if (id !== workspaceId || current.workspace?.workspaceId !== id || current.workspace.workspaceMemberId !== member) {
          throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
        }
        return current;
      },
    };
    if (scopes) {
      const { token, bearer } = await service.create(ctx, { projectId, scopes });
      send(201, { token: metadata(token), bearer });
    } else if (match[2]) {
      const { token } = await service.revoke(ctx, { projectId, credentialId: segment(match[2]) });
      send(200, { token: metadata(token) });
    } else {
      const { tokens } = await service.list(ctx, { projectId });
      send(200, { tokens: tokens.map(metadata) });
    }
  } catch (cause) {
    const result = failure(cause);
    send(status[result.error.code], result);
  }
  return true;
}
