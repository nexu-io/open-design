import { ExternalMcpError } from '../contracts/external-mcp.js';
import { CloudError } from '../contracts/errors.js';
import { classifyProjectSaveError, type ProjectSaveOperation } from '../observability/metrics.js';
import { getProjectPollingState, recordAgentChange, restoreVersion, saveSnapshot, type WriteDeps } from './index.js';

function invalid(): never {
  throw new CloudError('INVALID_ARGUMENT', 'Invalid project request');
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function string(value: unknown, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.includes('\0')) invalid();
  return value;
}

function revision(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) return value;
  return invalid();
}

function list<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid();
  return value.map(parse);
}

function file(item: Record<string, unknown>) {
  return {
    path: string(item.path),
    ...(item.contentType !== undefined && { contentType: string(item.contentType) }),
  };
}

function put(value: unknown) {
  const item = object(value);
  const encoding = item.encoding === undefined ? 'utf8' : item.encoding;
  if (encoding !== 'utf8' && encoding !== 'base64') invalid();
  if (typeof item.content !== 'string') invalid();
  if (encoding === 'base64' && (!/^[A-Za-z0-9+/]*={0,2}$/.test(item.content) ||
    item.content.replace(/=+$/, '').length % 4 === 1 ||
    (item.content.includes('=') && item.content.length % 4 !== 0))) invalid();
  return { ...file(item), content: item.content, encoding } as const;
}

function segment(raw: string) {
  try {
    return string(decodeURIComponent(raw));
  } catch {
    return invalid();
  }
}

async function dispatch(deps: WriteDeps, request: Request) {
  const url = new URL(request.url);
  const match = /^\/api\/design\/projects\/([^/]+)\/(snapshot|versions\/([^/]+)\/restore|agent-changes|state)$/.exec(url.pathname);
  if (!match || request.method !== (match[2] === 'state' ? 'GET' : 'POST')) {
    throw new CloudError('NOT_FOUND', 'Route not found');
  }
  const projectId = segment(match[1]!);
  const workspace = url.searchParams.get('workspaceId') ?? request.headers.get('x-od-workspace-id') ?? request.headers.get('x-workspace-id');
  if (match[2] === 'state') return getProjectPollingState(deps, {
    projectId, workspaceId: string(workspace), filePath: url.searchParams.get('filePath'),
  });

  const body = object(await request.json().catch(invalid));
  const common = {
    projectId, workspaceId: string(body.workspaceId ?? workspace), requestId: string(body.requestId),
    ...(body.label !== undefined && { label: string(body.label, true) }),
  };
  if (match[3]) {
    return restoreVersion(deps, {
      ...common, targetVersionId: segment(match[3]),
      ...(body.expectedRevision !== undefined && { expectedRevision: revision(body.expectedRevision) }),
    });
  }
  const summary = body.summary === undefined ? '' : string(body.summary, true);
  if (match[2] === 'agent-changes') {
    return recordAgentChange(deps, { ...common, summary, shelfRevision: revision(body.shelfRevision) });
  }
  const source = body.source === undefined ? 'manual' : body.source;
  if (source !== 'manual' && source !== 'visual') invalid();
  return saveSnapshot(deps, {
    ...common, summary, source, expectedRevision: revision(body.expectedRevision),
    puts: list(body.puts, put), deletes: list(body.deletes, item => string(item)),
    blobRefs: list(body.blobRefs, value => {
      const item = object(value);
      return { ...file(item), blobSha256: string(item.blobSha256) };
    }),
  });
}

function resolveSaveOperation(request: Request): ProjectSaveOperation | null {
  try {
    const url = new URL(request.url);
    const match = /^\/api\/design\/projects\/[^/]+\/(snapshot|versions\/[^/]+\/restore|agent-changes)$/.exec(url.pathname);
    if (!match || request.method !== 'POST') return null;
    if (match[1] === 'snapshot') return 'snapshot';
    if (match[1] === 'agent-changes') return 'agent_change';
    return 'restore';
  } catch {
    return null;
  }
}

// Mount after preview isolation and session resolution, with request-scoped authorization.
export async function handleWriteRequest(deps: WriteDeps, request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' };
  const operation = resolveSaveOperation(request);
  try {
    const data = await dispatch(deps, request);
    if (operation) {
      deps.metrics?.recordProjectSave({ operation, outcome: 'success', failureCode: 'none' });
    }
    return Response.json(data, { headers });
  } catch (error) {
    if (operation) {
      const classified = classifyProjectSaveError(error);
      if (classified) {
        deps.metrics?.recordProjectSave({
          operation,
          outcome: classified.outcome,
          failureCode: classified.failureCode,
        });
      }
    }
    if (error instanceof ExternalMcpError) {
      const { code, message, retryable, retryAfterMs } = error.failure.error;
      if (code === 'PROJECT_BUSY' || code === 'REQUEST_CONFLICT' || code === 'RECONCILIATION_REQUIRED') {
        return Response.json({ error: { code, message, retryable, retryAfterMs, applied: false } },
          { status: code === 'PROJECT_BUSY' ? 423 : 409, headers });
      }
    }
    if (!(error instanceof CloudError)) throw error;
    return Response.json(error.toJSON(), { status: error.status, headers });
  }
}
