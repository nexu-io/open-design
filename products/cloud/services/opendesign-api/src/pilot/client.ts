import { httpUrl } from '../auth/common.js';
import { CloudError } from '../contracts/errors.js';

/** Resolve shelfProjectId on the server after authorizing the project. */
export interface PilotProject {
  shelfProjectId: string;
  name: string;
  access: 'rw' | 'ro';
}

export interface PilotStatus {
  state: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  text?: string;
  reason?: 'quota_exceeded';
  /** Model-reported usage of the final answer only. AMR owns settlement. */
  usage?: { input: number; output: number; total: number; cost: number };
  revisions?: Record<string, string>;
}

export interface PilotClient {
  create(token: string, requestId: string, project?: PilotProject): Promise<string>;
  input(token: string, sessionId: string, requestId: string, text: string): Promise<string>;
  /** Pilot looks up the original input requestId, not its command receipt. */
  status(token: string, sessionId: string, requestId: string): Promise<PilotStatus>;
  /** Use a new stable ID for cancel. It shares the input's idempotency namespace. */
  cancel(token: string, sessionId: string, requestId: string): Promise<void>;
}

type Json = Record<string, unknown>;
const shelfId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const session = /^[a-f0-9-]{36}$/;

function protocol(): never {
  throw new CloudError('SERVICE_UNAVAILABLE', 'Invalid Pilot response', { retryable: false });
}

function invalid(): never {
  throw new CloudError('INVALID_ARGUMENT', 'Invalid Pilot request');
}

function object(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) protocol();
  return value as Json;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0') && Buffer.byteLength(value) <= 256;
}

function route(sessionId: string, requestId: string) {
  if (!session.test(sessionId) || !identifier(requestId)) invalid();
  return `/v1/sessions/${sessionId}`;
}

function failure(status: number): never {
  switch (status) {
    case 400: invalid();
    case 401: throw new CloudError('UNAUTHORIZED', 'Pilot authorization expired');
    case 402: throw new CloudError('QUOTA_EXCEEDED', 'Pilot funding declined', { status });
    case 403: throw new CloudError('FORBIDDEN', 'Pilot access denied');
    case 404: case 410: throw new CloudError('NOT_FOUND', 'Pilot session or input unavailable', { status });
    case 409: throw new CloudError('CONFLICT', 'Pilot request conflict');
    case 413: throw new CloudError('PAYLOAD_TOO_LARGE', 'Pilot input too large');
    case 423: throw new CloudError('PROJECT_BUSY', 'Pilot project busy');
    case 429: throw new CloudError('SERVICE_UNAVAILABLE', 'Pilot rate limited', { status });
    default: throw new CloudError('SERVICE_UNAVAILABLE', 'Pilot unavailable', { retryable: status >= 500 || status === 408 });
  }
}

function answer(event: Json, token: string): PilotStatus {
  if (typeof event.text !== 'string' || event.text.includes(token)) protocol();
  const result: PilotStatus = { state: 'completed', text: event.text };
  if (event.usage != null) {
    const { input, output, total, cost } = object(event.usage);
    if (typeof input === 'number' && typeof output === 'number' && typeof total === 'number' &&
        [input, output, total].every(n => Number.isSafeInteger(n) && n >= 0) &&
        typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) {
      result.usage = { input, output, total, cost };
    }
  }
  return result;
}

export function createPilotClient({ origin, fetcher = fetch }: { origin: string; fetcher?: typeof fetch }): PilotClient {
  const base = httpUrl(origin);
  if (base.pathname !== '/' || base.search || base.hash) throw new Error('Invalid Pilot origin');

  async function request(token: string, path: string, signal: AbortSignal, payload?: Json) {
    if (!/^amr-grant-[A-Za-z0-9_-]{43}$/.test(token)) throw new CloudError('UNAUTHORIZED', 'Invalid Pilot grant');
    const body = payload && JSON.stringify(payload);
    if (body && Buffer.byteLength(body) > 262144) throw new CloudError('PAYLOAD_TOO_LARGE', 'Pilot input too large');
    const interrupted = () => new CloudError('SERVICE_UNAVAILABLE', 'Pilot request unavailable', {
      ...(body && { details: { outcome: 'unknown' } }),
    });
    let response: Response;
    try {
      response = await fetcher(new URL(path, base), {
        method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal,
        headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
        ...(body && { body }),
      });
    } catch {
      throw interrupted();
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      failure(response.status);
    }
    return object(await response.json().catch(() => { throw interrupted(); }));
  }

  // The authoritative answer is either at finalCursor or directly before its turn.end.
  // Never return the latest assistant message from another turn, discarded text or tool output.
  async function history(token: string, root: string, finalCursor: string, signal: AbortSignal) {
    let after = '';
    let previous: Json | undefined;
    const seen = new Set<string>();
    while (!signal.aborted) {
      const query = new URLSearchParams({ limit: '50' });
      if (after) query.set('after', after);
      const page = await request(token, root + '/history?' + query, signal);
      if (!Array.isArray(page.items) || !page.items.length) protocol();
      for (const item of page.items) {
        const event = object(item);
        if (!identifier(event.cursor) || event.v !== 1) protocol();
        if (event.cursor === finalCursor) {
          const last = event.type === 'turn.end' && event.reason === 'completed' ? previous : event;
          if (last?.type !== 'assistant') protocol();
          return answer(last, token);
        }
        previous = event;
      }
      if (page.hasMore === false || !identifier(page.next) || page.next !== previous?.cursor || seen.has(page.next)) protocol();
      after = page.next;
      seen.add(after);
    }
    throw new CloudError('SERVICE_UNAVAILABLE', 'Pilot history timed out');
  }

  return {
    async create(token, requestId, project) {
      if (!identifier(requestId)) invalid();
      const projects: PilotProject[] = [];
      if (project !== undefined) {
        if (!project || !identifier(project.shelfProjectId) || !shelfId.test(project.shelfProjectId) ||
            !identifier(project.name) || !/^[A-Za-z0-9_-]{1,128}$/.test(project.name) ||
            (project.access !== 'rw' && project.access !== 'ro')) invalid();
        projects.push({ shelfProjectId: project.shelfProjectId, name: project.name, access: project.access });
      }
      const signal = AbortSignal.timeout(15000);
      const { models } = await request(token, '/v1/models', signal);
      if (!Array.isArray(models)) protocol();
      if (!models.length) throw new CloudError('FORBIDDEN', 'No eligible Pilot model');
      const defaults = models.map(object).filter(model => model.default === true);
      const model = defaults[0];
      if (defaults.length !== 1 || !identifier(model?.provider) || !identifier(model.id)) protocol();
      const { sessionId } = await request(token, '/v1/sessions', signal, {
        requestId, modelProvider: model.provider, modelId: model.id, instructions: '',
        ...(projects.length && { projects }),
      });
      if (!identifier(sessionId) || !session.test(sessionId)) protocol();
      return sessionId;
    },

    async input(token, sessionId, requestId, text) {
      if (typeof text !== 'string' || !text.trim() || text.includes('\0')) invalid();
      if (Buffer.byteLength(text) > 131072) throw new CloudError('PAYLOAD_TOO_LARGE', 'Pilot input too large');
      const { commandId } = await request(token, route(sessionId, requestId) + '/inputs', AbortSignal.timeout(15000), {
        requestId, text, mediaPolicy: { version: 1, mode: 'forbid' },
      });
      if (!identifier(commandId) || commandId.includes(token)) protocol();
      return commandId;
    },

    async status(token, sessionId, requestId) {
      const root = route(sessionId, requestId);
      const signal = AbortSignal.timeout(15000);
      const status = await request(token, root + '/inputs?' + new URLSearchParams({ requestId }), signal);
      if (status.requestId !== requestId) protocol();
      switch (status.state) {
        case 'queued': case 'cancelled': return { state: status.state };
        case 'failed':
          // Only expose a known category, never provider messages or arbitrary reason strings.
          return status.reason === 'quota_exceeded' ? { state: 'failed', reason: 'quota_exceeded' } : { state: 'failed' };
        case 'processing': return { state: 'running' };
        case 'completed': {
          if (!identifier(status.finalCursor)) protocol();
          const result = await history(token, root, status.finalCursor, signal);
          if (status.revisions != null) {
            const revisions = Object.entries(object(status.revisions));
            result.revisions = Object.fromEntries(revisions.map(([id, rev]) => {
              if (!shelfId.test(id) || typeof rev !== 'string' || !/^[1-9]\d*$/.test(rev)) protocol();
              return [id, rev];
            }));
          }
          return result;
        }
        default: protocol();
      }
    },

    async cancel(token, sessionId, requestId) {
      const { commandId } = await request(token, route(sessionId, requestId) + '/cancel',
        AbortSignal.timeout(15000), { requestId });
      if (!identifier(commandId)) protocol();
    },
  };
}
