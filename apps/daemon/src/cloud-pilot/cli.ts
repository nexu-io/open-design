import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { DesignPilotRun, DesignPilotStart } from '@open-design/contracts';

const help = `Usage:
  od pilot start <projectId> <requestId> --session-fd 3 --prompt-file <path|-> [--json]
  od pilot status <projectId> <requestId> --session-fd 3 [--json]
  od pilot cancel <projectId> <requestId> --session-fd 3 [--json]

A trusted caller supplies an existing Cloud session on a separate private descriptor
as JSON with origin, session, workspaceId and workspaceMemberId. No local login or
daemon credentials are used. Keep the same request ID when recovering a lost reply.`;

function valid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value &&
    value !== '.' && value !== '..' && !/[\\/\x00-\x1f\x7f]/.test(value) && Buffer.byteLength(value) <= 256;
}

function sessionFrom(fd: string | undefined) {
  if (!fd || !/^[1-9]\d*$/.test(fd) || Number(fd) < 3) throw new Error();
  const { origin, session, workspaceId, workspaceMemberId } = JSON.parse(readFileSync(Number(fd), 'utf8'));
  const url = new URL(origin);
  if (url.origin !== origin || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) ||
      typeof session !== 'string' || !/^[\w-]{43}$/.test(session) ||
      !valid(workspaceId) || !valid(workspaceMemberId) || /,/.test(workspaceMemberId)) throw new Error();
  return { origin, session, workspaceId, workspaceMemberId };
}

export async function runCloudPilot(args: string[]) {
  if (!args.length || args.includes('--help') || args.includes('-h')) return console.log(help);
  const json = args.includes('--json');
  // Never print a parse error, upstream body or network exception containing user input.
  let failure = 'INVALID_ARGUMENT';
  try {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
      'session-fd': { type: 'string' }, 'prompt-file': { type: 'string' }, json: { type: 'boolean' },
    } });
    const [action, project, requestId] = positionals;
    const file = values['prompt-file'];
    if (positionals.length !== 3 || !action || !['start', 'status', 'cancel'].includes(action) ||
        !valid(project) || !valid(requestId) || (action === 'start') !== (file !== undefined)) throw new Error();
    failure = 'INVALID_CLOUD_SESSION';
    const { origin, session, workspaceId, workspaceMemberId } = sessionFrom(values['session-fd']);
    let body: string | undefined;
    let path = '/api/design/projects/' + encodeURIComponent(project) + '/pilot/runs';
    if (file !== undefined) {
      failure = 'INVALID_PROMPT';
      const text = readFileSync(file === '-' ? 0 : file, 'utf8');
      if (!text.trim() || text.length > 32768 || text.includes('\0') || text.includes(session)) throw new Error();
      body = JSON.stringify({ requestId, text } satisfies DesignPilotStart);
    } else {
      path += '/' + encodeURIComponent(requestId);
      if (action === 'cancel') { path += '/cancel'; body = '{}'; }
    }
    failure = 'PILOT_UNAVAILABLE';
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { origin, cookie: 'od_session=' + session, 'x-od-workspace-id': workspaceId,
        'x-od-workspace-member-id': workspaceMemberId, ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body }),
    });
    if (!response.ok) {
      failure = 'HTTP_' + response.status;
      await response.body?.cancel();
      throw new Error();
    }
    const run = await response.json() as DesignPilotRun;
    if (run.requestId !== requestId || !['queued', 'running', 'completed', 'cancelled', 'failed'].includes(run.state) ||
        (run.text !== undefined && (typeof run.text !== 'string' || run.text.includes(session)))) throw new Error();
    const { state, text, reason, usage } = run;
    const result: DesignPilotRun = { requestId, state,
      ...(state === 'completed' && text !== undefined && { text }),
      ...(state === 'failed' && reason === 'quota_exceeded' && { reason }),
      ...(state === 'completed' && usage && [usage.input, usage.output, usage.total, usage.cost].every(Number.isFinite) &&
        { usage: { input: usage.input, output: usage.output, total: usage.total, cost: usage.cost } }) };
    console.log(json ? JSON.stringify(result) : [state, result.reason, result.text].filter(Boolean).join('\n'));
  } catch {
    process.exitCode = 1;
    if (json) console.log(JSON.stringify({ error: failure }));
    else console.error('Pilot: ' + failure + '. See od pilot --help.');
  }
}
