import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

type Received = { sessionId: string; requestId: string; text: string; recordOnDisk: any; mediaPolicy?: unknown; controlled?: boolean };
type ProjectInput = { shelfProjectId: string; name: string; access: 'rw' | 'ro' };
type Mount = { name: string; shelfProjectId: string; path: string; writable: boolean };
type Created = { requestId: string; modelProvider: string; modelId: string; instructions: string; projects?: ProjectInput[] };

/** Where Pilot mounts a session's projects (OPEND-6526). */
export function mountsOf(session: Created): Mount[] {
  return (session.projects ?? []).map(project => ({
    name: project.name,
    shelfProjectId: project.shelfProjectId,
    path: `${project.access === 'rw' ? '/workspace/projects' : '/workspace/refs'}/${project.name}/`,
    writable: project.access === 'rw',
  }));
}

/** What Pilot streams for an input before its final reply: draft frames, or settled events without a cursor. */
type PilotProgress = { text: string; tools: unknown[]; thinking?: string; thinkingOffset?: number };
type TurnItem = { progress: PilotProgress } | Record<string, unknown>;

/** Pilot's HTTP protocol, reduced to the calls a send makes. */
export function startPilot(readRecord: () => Promise<any>, isComplete = () => true,
  readMounts: (session: Created) => Mount[] | undefined = mountsOf,
  turnItems: (requestId: string) => TurnItem[] = () => [],
  failureReason: (requestId: string) => string | undefined = () => undefined,
  revisionsFor: (requestId: string, session: Created) => Record<string, string> | undefined = () => undefined,
  formatFailedInput: (requestId: string, finalCursor: string | null, reason: string) => Record<string, unknown> = (
    requestId,
    finalCursor,
    reason,
  ) => ({ requestId, state: 'failed', finalCursor, reason })) {
  const requests: Array<{ path: string; method: string; authorization?: string }> = [];
  const sessions = new Map<string, Map<string, string>>();
  const created = new Map<string, Created & { sessionId: string }>();
  const received: Received[] = [];
  const approvalSnapshots = new Map<string, {
    approvalsRevision: number;
    consentRevision: number;
    approvals: Array<Record<string, unknown>>;
  }>();
  const approvalDecisions: Array<{ sessionId: string; approvalId: string; body: Record<string, unknown> }> = [];
  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  /**
   * Every input's events in order, numbered with cursors: its turn items, then a final reply. A draft frame is
   * kept with the cursor it follows (`at`); a settled event with its own cursor minus one.
   */
  const timeline = (inputs: Map<string, string>) => {
    const frames: Array<{ at: number; event?: Record<string, unknown> & { cursor: string }; progress?: PilotProgress }> = [];
    const finals = new Map<string, string>();
    let cursor = 0;
    const settle = (event: Record<string, unknown>) => {
      frames.push({ at: cursor, event: { v: 1, cursor: String(cursor + 1), entryId: cursor + 1, ...event } });
      cursor += 1;
    };
    for (const requestId of inputs.keys()) {
      for (const item of turnItems(requestId)) {
        if ('progress' in item) frames.push({ at: cursor, progress: item.progress as PilotProgress });
        else settle(item);
      }
      settle({ type: 'assistant', text: `Pilot finished ${requestId}`, calls: [], usage: { input: 1, output: 1, total: 2, cost: 0 }, outcome: 'stop' });
      finals.set(requestId, String(cursor));
    }
    return { frames, finals };
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://pilot.test');
    requests.push({ path: url.pathname, method: req.method ?? '', authorization: req.headers.authorization });
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return reply(res, 200, { models: [{ provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku', default: true }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') {
      const body = await readBody(req) as Created;
      let session = created.get(body.requestId);
      if (!session) {
        session = { ...body, sessionId: `s-${created.size + 1}` };
        created.set(body.requestId, session);
        sessions.set(session.sessionId, new Map());
      }
      return reply(res, 200, { sessionId: session.sessionId });
    }
    const lookup = /^\/v1\/sessions\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && lookup) {
      const sessionId = decodeURIComponent(lookup[1]);
      const session = [...created.values()].find(entry => entry.sessionId === sessionId);
      if (!session || !sessions.has(sessionId)) return reply(res, 404, { error: { code: 'not_found' } });
      return reply(res, 200, { sessionId, state: 'idle', createdBy: null, reason: null, queuedInput: false, mounts: readMounts(session) });
    }
    const turnApprovalsMatch = /^\/v1\/sessions\/([^/]+)\/inputs\/([^/]+)\/approvals$/.exec(url.pathname);
    if (req.method === 'GET' && turnApprovalsMatch) {
      const sessionId = decodeURIComponent(turnApprovalsMatch[1]);
      const turnReqId = decodeURIComponent(turnApprovalsMatch[2]);
      const sessionInputs = sessions.get(sessionId);
      if (!sessionInputs || !sessionInputs.has(turnReqId)) return reply(res, 404, { error: { code: 'not_found' } });
      const key = `${sessionId}:${turnReqId}`;
      const state = approvalSnapshots.get(key) ?? { approvalsRevision: 0, consentRevision: 0, approvals: [] };
      const since = url.searchParams.get('sinceRevision');
      const inputState = isComplete() ? 'completed' : 'processing';
      if (since !== null && Number(since) === state.approvalsRevision) {
        return reply(res, 200, {
          unchanged: true,
          inputState,
          approvalsRevision: state.approvalsRevision,
          consentRevision: state.consentRevision,
        });
      }
      return reply(res, 200, {
        sessionId,
        requestId: turnReqId,
        runId: `run-${turnReqId}`,
        inputState,
        effectiveMediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
        scopeRevisions: { workspace: 0, actor: 0, session: 0 },
        approvalsRevision: state.approvalsRevision,
        consentRevision: state.consentRevision,
        approvals: state.approvals,
      });
    }
    const decisionMatch = /^\/v1\/sessions\/([^/]+)\/approvals\/([^/]+)\/decision$/.exec(url.pathname);
    if (req.method === 'POST' && decisionMatch) {
      const sessionId = decodeURIComponent(decisionMatch[1]);
      const approvalId = decodeURIComponent(decisionMatch[2]);
      const body = await readBody(req) as { decision: 'approve' | 'decline'; expectedRevision: number };
      for (const [key, state] of approvalSnapshots.entries()) {
        if (!key.startsWith(`${sessionId}:`)) continue;
        const idx = state.approvals.findIndex(item => item.approvalId === approvalId);
        if (idx < 0) continue;
        const record = state.approvals[idx] as Record<string, unknown>;
        if (record.status !== 'pending') {
          return reply(res, 409, { error: { code: 'approval_terminal', details: { approval: record, approvalsRevision: state.approvalsRevision, consentRevision: state.consentRevision } } });
        }
        if (record.revision !== body.expectedRevision) {
          return reply(res, 409, { error: { code: 'approval_revision_conflict', details: { approval: record, approvalsRevision: state.approvalsRevision, consentRevision: state.consentRevision } } });
        }
        approvalDecisions.push({ sessionId, approvalId, body });
        const updated = {
          ...record,
          status: body.decision === 'approve' ? 'approved' : 'declined',
          revision: Number(record.revision) + 1,
          updatedAt: new Date().toISOString(),
        };
        state.approvals[idx] = updated;
        state.approvalsRevision += 1;
        return reply(res, 200, {
          approval: updated,
          idempotentReplay: false,
          approvalsRevision: state.approvalsRevision,
          consentRevision: state.consentRevision,
          alwaysAllowGranted: false,
          batchApprovedIds: [],
        });
      }
      return reply(res, 404, { error: { code: 'not_found' } });
    }
    const match = /^\/v1\/sessions\/([^/]+)\/(inputs|controlled-inputs|events|history)$/.exec(url.pathname);
    const inputs = match ? sessions.get(decodeURIComponent(match[1])) : undefined;
    if (!match || !inputs) return reply(res, 404, { error: { code: 'not_found' } });
    const sessionId = decodeURIComponent(match[1]);
    if (req.method === 'GET' && match[2] !== 'inputs' && match[2] !== 'controlled-inputs') {
      const after = Number(url.searchParams.get('after'));
      const { frames } = timeline(inputs);
      const shown = frames.filter(frame => frame.at >= after);
      if (match[2] === 'history') return reply(res, 200, { items: shown.flatMap(frame => frame.event ? [frame.event] : []), next: null });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      for (const frame of shown) {
        if (frame.event) res.write(`id: ${frame.event.cursor}\nevent: settled\ndata: ${JSON.stringify(frame.event)}\n\n`);
        else res.write(`event: progress\ndata: ${JSON.stringify({ v: 1, offset: 0, ...frame.progress })}\n\n`);
        // Give the conversation notifier a chance to flush before the model finishes.
        if (frame.progress?.thinkingOffset) await delay(150);
      }
      return;
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (typeof body.text !== 'string' || body.text.includes('\0')) return reply(res, 400, { error: { code: 'invalid_request' } });
      const controlled = match[2] === 'controlled-inputs';
      received.push({ sessionId, requestId: body.requestId, text: body.text, mediaPolicy: body.mediaPolicy, controlled, recordOnDisk: await readRecord() });
      if (!inputs.has(body.requestId)) inputs.set(body.requestId, body.text);
      if (controlled) {
        return reply(res, 200, {
          commandId: `cmd-${body.requestId}`,
          requestId: body.requestId,
          runId: `run-${body.requestId}`,
          effectiveMediaPolicy: {
            version: 1,
            mode: body.mediaPolicy?.mode ?? 'ask',
            failFastOnApproval: Boolean(body.mediaPolicy?.failFastOnApproval),
            approvalTimeoutMs: Number(body.mediaPolicy?.approvalTimeoutMs ?? 300_000),
          },
          scopeRevisions: { workspace: 0, actor: 0, session: 0 },
          approvalsRevision: 0,
          consentRevision: 0,
        });
      }
      return reply(res, 200, { commandId: `cmd-${body.requestId}` });
    }
    const requestId = url.searchParams.get('requestId') ?? '';
    if (!inputs.has(requestId)) return reply(res, 404, { error: { code: 'not_found' } });
    const completed = isComplete();
    const finalCursor = completed ? timeline(inputs).finals.get(requestId) ?? null : null;
    const reason = completed && failureReason(requestId);
    if (reason) return reply(res, 200, formatFailedInput(requestId, finalCursor, reason));
    const session = [...created.values()].find(entry => entry.sessionId === sessionId);
    const revisions = completed && session ? revisionsFor(requestId, session) : undefined;
    return reply(res, 200, { requestId, state: completed ? 'completed' : 'processing', finalCursor, reason: null, ...(revisions ? { revisions } : {}) });
  });
  return { server, sessions, created, received, requests, approvalSnapshots, approvalDecisions };
}
