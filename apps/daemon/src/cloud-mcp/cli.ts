import { fstatSync, readFileSync, writeSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type {
  DesignMcpCreateTokenResponse, DesignMcpErrorCode, DesignMcpFailure, DesignMcpListTokensResponse, DesignMcpToken,
} from '@open-design/contracts';

const help = `Usage:
  od design-mcp list <projectId> --session-fd 3 [--json]
  od design-mcp config <projectId> --session-fd 3 [--json]
  od design-mcp create <projectId> --session-fd 3 --token-fd 4 [--write] [--json]
  od design-mcp revoke <projectId> <credentialId> --session-fd 3 [--json]

Supply the existing Cloud session as JSON on a private descriptor, as for od pilot
(origin, session, workspaceId, workspaceMemberId). Send the one-time PAT to a
separate private pipe or a new owner-only file. Never put secrets in arguments.
Tokens last one hour. Read-only tokens cannot write. Even with --write, a locked,
past-due or archived project can be temporarily read-only. Use config for the
Streamable HTTP URL and replace <PAT> in your client's secure header settings.`;

const errors: readonly DesignMcpErrorCode[] = [
  'INVALID_ARGUMENT', 'UNAUTHORIZED', 'FORBIDDEN', 'WORKSPACE_FORBIDDEN', 'INSUFFICIENT_SCOPE',
  'PROJECT_NOT_FOUND', 'VERSION_NOT_FOUND', 'NOT_FOUND', 'REVISION_CONFLICT', 'REQUEST_CONFLICT',
  'RECONCILIATION_REQUIRED', 'REVISION_GC_PURGED', 'PAYLOAD_TOO_LARGE', 'PROJECT_BUSY',
  'QUOTA_EXCEEDED', 'AUTH_UNAVAILABLE', 'SHELF_UNAVAILABLE', 'SERVICE_UNAVAILABLE',
];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function valid(id: unknown): id is string {
  return typeof id === 'string' && !!id && id.trim() === id && id !== '.' && id !== '..' &&
    !/[\\/\x00-\x1f\x7f]/.test(id) && Buffer.byteLength(id) <= 256;
}

function descriptor(value?: string) {
  if (!value || !/^[1-9]\d*$/.test(value) || Number(value) < 3 || !Number.isSafeInteger(Number(value))) throw new Error();
  const fd = Number(value);
  const stat = fstatSync(fd);
  if (stat.uid !== process.getuid?.() || !(stat.isFIFO() || stat.isSocket() ||
      (stat.isFile() && !(stat.mode & 0o077) && stat.nlink === 1))) throw new Error();
  return { fd, stat };
}

function readSession(fd: number) {
  const { origin, session, workspaceId, workspaceMemberId } = JSON.parse(readFileSync(fd, 'utf8'));
  const url = new URL(origin);
  if (url.origin !== origin || (origin !== 'https://open-design-cloud.powerformer.net' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) ||
      typeof session !== 'string' || !/^[\w-]{43}$/.test(session) || !valid(workspaceId) ||
      !valid(workspaceMemberId) || workspaceId.includes(',') || workspaceMemberId.includes(',')) throw new Error();
  return { origin: url.origin, session, workspaceId, workspaceMemberId };
}

function timestamp(value: unknown) {
  return typeof value === 'string' && new Date(value).toISOString() === value;
}

function describe(token: DesignMcpToken) {
  return [token.credentialId, token.scopes.length === 2 ? 'Read/write' : 'Read-only token',
    token.revokedAt ? 'Revoked ' + token.revokedAt : 'Expires ' + token.expiresAt].join('   ');
}

export async function runCloudMcp(args: string[]) {
  if (!args.length || args.includes('--help') || args.includes('-h')) return console.log(help);
  const json = args.includes('--json');
  let code = 'INVALID_ARGUMENT';
  let issued: string | undefined;
  try {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
      'session-fd': { type: 'string' }, 'token-fd': { type: 'string' }, write: { type: 'boolean' }, json: { type: 'boolean' },
    } });
    const [action, projectId, credential] = positionals;
    const create = action === 'create';
    const revoke = action === 'revoke';
    if (!action || !['create', 'list', 'revoke', 'config'].includes(action) || !valid(projectId) ||
        positionals.length !== (revoke ? 3 : 2) || (revoke && !uuid.test(credential!)) ||
        create !== (values['token-fd'] !== undefined) || (!create && values.write)) throw new Error();
    const input = descriptor(values['session-fd']);
    const output = create ? descriptor(values['token-fd']) : undefined;
    if (output) {
      const { stat } = output;
      if (stat.isFile()) {
        if (stat.size !== 0) throw new Error();
        // Probe the open descriptor itself. Mode bits cannot distinguish O_RDONLY from O_WRONLY.
        writeSync(output.fd, Buffer.alloc(0));
      }
      for (const other of [input.stat, fstatSync(0), fstatSync(1), fstatSync(2)]) {
        if (stat.dev === other.dev && stat.ino === other.ino) throw new Error();
      }
    }
    code = 'INVALID_CLOUD_SESSION';
    const { origin, session, workspaceId, workspaceMemberId } = readSession(input.fd);
    const path = '/api/design/projects/' + encodeURIComponent(projectId) + '/mcp-tokens' + (revoke ? '/' + credential : '');
    const scopes = values.write ? ['project.read', 'project.write'] : ['project.read'];
    code = 'SERVICE_UNAVAILABLE';
    const response = await fetch(origin + path, {
      method: create ? 'POST' : revoke ? 'DELETE' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { origin, cookie: 'od_session=' + session, 'x-od-workspace-id': workspaceId,
        'x-od-workspace-member-id': workspaceMemberId, ...(create && { 'content-type': 'application/json' }) },
      ...(create && { body: JSON.stringify({ scopes }) }),
    });
    const data = await response.json() as Partial<DesignMcpCreateTokenResponse & DesignMcpListTokensResponse & DesignMcpFailure>;
    if (response.status !== (create ? 201 : 200)) {
      if (data?.error && errors.includes(data.error.code)) code = data.error.code;
      else if (response.status === 404) code = 'NOT_FOUND';
      throw new Error();
    }
    // Reconstruct each field instead of serializing the service response.
    function metadata(token: DesignMcpToken): DesignMcpToken {
      const { credentialId, createdAt, expiresAt, revokedAt, scopes: granted } = token;
      if (typeof credentialId !== 'string' || !uuid.test(credentialId) || token.projectId !== projectId ||
          token.workspaceId !== workspaceId || !timestamp(createdAt) || !timestamp(expiresAt) ||
          (revokedAt !== null && !timestamp(revokedAt)) || !Array.isArray(granted) ||
          granted[0] !== 'project.read' || !(granted.length === 1 || (granted.length === 2 && granted[1] === 'project.write')) ||
          (revoke && (credentialId !== credential || !revokedAt)) ||
          (create && (granted.length !== scopes.length || revokedAt))) throw new Error();
      return { credentialId, projectId: token.projectId, workspaceId, scopes: granted, createdAt, expiresAt, revokedAt };
    }
    if (create || revoke) {
      if (!data.token) throw new Error();
      const token = metadata(data.token);
      if (output) {
        issued = token.credentialId;
        code = 'TOKEN_DELIVERY_FAILED';
        if (typeof data.bearer !== 'string' || !/^od_mcp_[\w-]{43}$/.test(data.bearer) ||
            data.bearer.includes(session) || writeSync(output.fd, data.bearer) !== data.bearer.length) throw new Error();
      }
      console.log(json ? JSON.stringify({ token }) : describe(token));
    } else {
      if (!Array.isArray(data.tokens)) throw new Error();
      const tokens = data.tokens.map(metadata);
      if (action === 'config') {
        const config = { type: 'http', url: origin + '/mcp', headers: { Authorization: 'Bearer <PAT>' } };
        console.log(JSON.stringify(config, null, json ? undefined : 2));
      } else console.log(json ? JSON.stringify({ tokens }) : tokens.map(describe).join('\n') || 'No tokens');
    }
  } catch {
    process.exitCode = 1;
    const message = issued ? 'Delivery failed. Revoke credential ' + issued + ' before creating another.'
      : code === 'INSUFFICIENT_SCOPE' ? 'A read-only token cannot write. With read/write access the project may be temporarily read-only.'
      : code === 'FORBIDDEN' ? 'Access denied. The project may be temporarily read-only.'
      : 'See od design-mcp --help.';
    if (json) console.log(JSON.stringify({ error: { code, message } }));
    else console.error(code + ': ' + message);
  }
}
