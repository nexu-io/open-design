import type { DesignPilotRun, DesignPilotStart } from '@open-design/contracts';
import type { IncomingMessage } from 'node:http';
import { validId } from '../auth/design-authorize.js';
import { browserPilotCredential, type DesignPilotCredential } from '../auth/pilot.js';
import type { authRoutes } from '../auth/routes.js';
import { selectedWorkspace } from '../auth/selection.js';
import { CloudError } from '../contracts/errors.js';

export interface PilotRunInput {
  actor: DesignPilotCredential;
  workspaceId: string;
  expectedMemberId: string;
  projectId: string;
  requestId: string;
}

const states = ['queued', 'running', 'completed', 'cancelled', 'failed'] as const satisfies readonly DesignPilotRun['state'][];

export type PilotRunView = DesignPilotRun;

/** The service must verify project access and match the original binding on every read and cancellation. */
export interface PilotHttpService {
  start(input: PilotRunInput & DesignPilotStart): Promise<PilotRunView>;
  get(input: PilotRunInput): Promise<PilotRunView>;
  cancel(input: PilotRunInput): Promise<PilotRunView>;
}

interface PilotHttpDeps {
  auth: Pick<ReturnType<typeof authRoutes>, 'requireSession' | 'browserWorkspace'> | undefined;
  service: PilotHttpService | undefined;
  appPublicOrigin: string | undefined;
  mergedOrigins?: readonly string[];
  readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown>;
}

function invalid(): never {
  throw new CloudError('INVALID_ARGUMENT', 'Invalid Pilot request');
}

function identifier(value: unknown): string {
  if (!validId(value) || Buffer.byteLength(value) > 256 || /[\\/]/.test(value)) invalid();
  return value;
}

function segment(raw: string): string {
  try { return identifier(decodeURIComponent(raw)); } catch { return invalid(); }
}

// The run record may contain credential bindings and leases. Never serialize it directly.
function publicRun(run: PilotRunView, requestId: string): PilotRunView {
  const { state, text, usage, revision, versionId } = run;
  if (run.requestId !== requestId || !states.includes(state) ||
      (text !== undefined && typeof text !== 'string') ||
      (revision !== undefined && (typeof revision !== 'string' || !/^[1-9]\d{0,18}$/.test(revision))) ||
      (versionId !== undefined && !validId(versionId)) ||
      (usage !== undefined && (!usage || !Number.isFinite(usage.cost) || usage.cost < 0 ||
        ![usage.input, usage.output, usage.total].every(value => Number.isSafeInteger(value) && value >= 0)))) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Invalid Pilot response');
  }
  return { requestId, state, ...(text !== undefined && { text }),
    ...(state === 'failed' && run.reason === 'quota_exceeded' && { reason: run.reason }),
    ...(state === 'completed' && revision !== undefined && { revision }),
    ...(state === 'completed' && versionId !== undefined && { versionId }),
    ...(usage && { usage: { input: usage.input, output: usage.output, total: usage.total, cost: usage.cost } }) };
}

export async function dispatchPilot(req: IncomingMessage, url: URL, deps: PilotHttpDeps): Promise<PilotRunView | undefined> {
  const match = /^\/api\/design\/projects\/([^/]+)\/pilot\/runs(?:\/([^/]+)(\/cancel)?)?$/.exec(url.pathname);
  if (!match) return undefined;
  const [, project, run, cancel] = match;
  const write = !run || !!cancel;
  if (req.method !== (write ? 'POST' : 'GET')) {
    throw new CloudError('INVALID_ARGUMENT', 'Method not allowed', { status: 405 });
  }
  const { auth, service, appPublicOrigin } = deps;
  if (!auth || !service || !appPublicOrigin) throw new CloudError('SERVICE_UNAVAILABLE', 'Pilot unavailable');
  if (write && ![new URL(appPublicOrigin).origin, ...(deps.mergedOrigins ?? [])].includes(req.headers.origin ?? '')) {
    throw new CloudError('FORBIDDEN', 'Same-origin request required');
  }
  const session = await auth.requireSession(req);
  const projectId = segment(project!);
  const workspaceId = selectedWorkspace(req.headers, url.searchParams);
  const memberId = req.headers['x-od-workspace-member-id'];
  if (!workspaceId || !validId(memberId) || memberId.includes(',')) invalid();
  for (const [key, value] of url.searchParams) {
    if (key === 'workspaceMemberId' && value !== memberId) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Conflicting member selection');
    }
    if (key !== 'workspaceId' && key !== 'workspaceMemberId') invalid();
  }
  let text: string | undefined;
  let requestId: string;
  if (write) {
    const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json' && (!cancel || type || req.headers['transfer-encoding'] ||
        (req.headers['content-length'] ?? '0') !== '0')) invalid();
    const body = await deps.readJsonBody(req, cancel ? 1024 : 256 * 1024);
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    if (cancel) {
      if (Object.keys(body).length) invalid();
      requestId = segment(run!);
    } else {
      if (Object.keys(body).some(k => k !== 'requestId' && k !== 'text')) invalid();
      const input = body as Record<string, unknown>;
      requestId = identifier(input.requestId);
      if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 32768 || input.text.includes('\0')) invalid();
      text = input.text;
    }
  } else {
    requestId = segment(run!);
  }
  const resolve = await auth.browserWorkspace(req);
  if (!resolve) throw new CloudError('UNAUTHORIZED', 'Browser session required');
  const current = await resolve(workspaceId);
  const ws = current.workspace;
  if (current.authUserId !== session.authUserId || current.appUserId !== session.appUserId ||
      ws?.workspaceId !== workspaceId || ws.workspaceMemberId !== memberId ||
      ws.lifecycleState === 'deleting' || ws.lifecycleState === 'deleted') {
    throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership changed');
  }
  if (text !== undefined && (ws.lifecycleState === 'locked' || ws.effectiveWriteAccess !== 'writable')) {
    throw new CloudError('FORBIDDEN', 'Workspace is not writable');
  }
  const input: PilotRunInput = { actor: browserPilotCredential(session, workspaceId),
    workspaceId, expectedMemberId: ws.workspaceMemberId, projectId, requestId };
  const result = text !== undefined ? await service.start({ ...input, text })
    : cancel ? await service.cancel(input) : await service.get(input);
  return publicRun(result, requestId);
}
