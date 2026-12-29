import type { IncomingMessage, ServerResponse } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { TLSSocket } from 'node:tls';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError, SUPPORTED_PROTOCOL_VERSIONS, type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { DesignMcpErrorCode, DesignMcpFailure } from '@open-design/contracts';
import { DesignAccessError, validId } from '../auth/design-authorize.js';
import { CloudError } from '../contracts/errors.js';
import { ExternalMcpError, type McpSubject, type McpToolName } from '../contracts/external-mcp.js';
import { createMcpRegistry, requestIdPattern, revisionPattern, toolNames, type McpEndpoint } from './registry.js';

const media = (value: string) => value.split(';', 1)[0]!.trim().toLowerCase();
const empty = { type: 'object', properties: {}, additionalProperties: false } as const;
const tools: Record<McpToolName, Tool> = {
  design_get_state: {
    name: 'design_get_state', description: 'Get the bound project’s current Design version and entry path.', inputSchema: empty,
  },
  design_read_entry: {
    name: 'design_read_entry', description: 'Read the current registered entry as UTF-8 text.', inputSchema: empty,
  },
  design_write_entry: {
    name: 'design_write_entry',
    description: 'Replace the existing HTML or Markdown entry at the expected revision. Reuse the request ID for retries.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['requestId', 'expectedRevision', 'path', 'content'],
      properties: {
        requestId: { type: 'string', pattern: requestIdPattern.source },
        expectedRevision: { type: 'string', pattern: revisionPattern.source },
        path: { type: 'string', minLength: 1, description: 'Exact current entry path.' },
        content: { type: 'string', minLength: 1, description: 'Up to 262144 UTF-8 bytes.' },
      },
    },
  },
};

const status: Record<DesignMcpErrorCode, number> = {
  INVALID_ARGUMENT: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, WORKSPACE_FORBIDDEN: 403, INSUFFICIENT_SCOPE: 403,
  PROJECT_NOT_FOUND: 404, VERSION_NOT_FOUND: 404, NOT_FOUND: 404, REVISION_CONFLICT: 409, REQUEST_CONFLICT: 409,
  RECONCILIATION_REQUIRED: 409, REVISION_GC_PURGED: 410, PAYLOAD_TOO_LARGE: 413, PROJECT_BUSY: 423,
  QUOTA_EXCEEDED: 429, AUTH_UNAVAILABLE: 503, SHELF_UNAVAILABLE: 503, SERVICE_UNAVAILABLE: 503,
};

function failure(cause: unknown): DesignMcpFailure {
  const external = cause instanceof ExternalMcpError ? cause.failure.error : undefined;
  const raw = external?.code ?? (cause instanceof DesignAccessError || cause instanceof CloudError ? cause.code : null);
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

function reject(res: ServerResponse, body: DesignMcpFailure) {
  if (body.error.code === 'UNAUTHORIZED') res.setHeader('WWW-Authenticate', 'Bearer');
  res.writeHead(status[body.error.code], { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function protocolError(res: ServerResponse, code: ErrorCode, message: string, httpStatus = 400) {
  res.writeHead(httpStatus, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }));
}

function proxyNetworks(cidrs: readonly string[] = []) {
  if (!Array.isArray(cidrs)) return null;
  const networks = new BlockList();
  for (const cidr of cidrs) {
    if (typeof cidr !== 'string') return null;
    const [address, prefix, ...extra] = cidr.split('/');
    const family = address && isIP(address);
    if (!family || address.includes('%') || extra.length || !prefix || !/^[1-9][0-9]{0,2}$/.test(prefix) ||
        Number(prefix) > (family === 4 ? 32 : 128)) return null;
    networks.addSubnet(address, Number(prefix), family === 4 ? 'ipv4' : 'ipv6');
  }
  // BlockList matches IPv4-mapped IPv6 too. Reject equivalent IPv4 catch-all rules.
  if (networks.check('0.0.0.0') && networks.check('255.255.255.255')) return null;
  return networks;
}

function trustedOrigin(req: IncomingMessage, origin: URL, networks: BlockList | null) {
  // Only the immediate TCP peer can attest to TLS termination. Ignore forwarded address chains.
  const peer = req.socket.remoteAddress;
  const local = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  const trustedPeer = local || (peer && networks?.check(peer, isIP(peer) === 6 ? 'ipv6' : 'ipv4'));
  const secure = (req.socket instanceof TLSSocket && req.socket.encrypted) ||
    (trustedPeer && req.headersDistinct['x-forwarded-proto']?.length === 1 && req.headers['x-forwarded-proto'] === 'https');
  return secure && origin.protocol === 'https:' && !origin.username && !origin.password &&
    origin.pathname === '/' && !origin.search && !origin.hash && req.headersDistinct.host?.length === 1 &&
    req.headers.host?.toLowerCase() === origin.host &&
    (req.headers.origin === undefined || req.headers.origin === origin.origin);
}

async function body(req: IncomingMessage): Promise<unknown> {
  // Allow JSON escapes even for a fully escaped 256 KiB entry.
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 2 * 1024 * 1024) {
      req.resume();
      throw new CloudError('PAYLOAD_TOO_LARGE', 'Request too large');
    }
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length)));
}

function toolResult(value: object, isError = false) {
  return { isError, structuredContent: { ...value }, content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

function requestBudget() {
  // Only authenticated IDs enter the map. Missing and invalid bearers share a separate bucket.
  const counts = new Map<string | undefined, number>();
  let reset = 0;
  return (credentialId?: string) => {
    const now = Date.now();
    if (now >= reset) { reset = now + 60000; counts.clear(); }
    const count = counts.get(credentialId) ?? 0;
    if (count >= (credentialId ? 120 : 20)) {
      throw new CloudError('QUOTA_EXCEEDED', 'Rate limited', { details: { retryAfterMs: reset - now } });
    }
    counts.set(credentialId, count + 1);
  };
}

export function createMcpHttp(endpoint: McpEndpoint, appPublicOrigin: string | undefined, path: '/mcp' | '/api/design/mcp') {
  const origin = appPublicOrigin && URL.parse(appPublicOrigin);
  const networks = proxyNetworks(endpoint.trustedProxyCidrs);
  const charge = requestBudget();
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!origin || !trustedOrigin(req, origin, networks)) throw new CloudError('FORBIDDEN', 'Untrusted origin');
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' });
        return res.end();
      }
      const { credentials, bindTool, handlers } = endpoint;
      if (typeof credentials?.authenticate !== 'function' || typeof credentials.resolveCredential !== 'function' ||
          typeof bindTool !== 'function' || !toolNames.some(name => typeof handlers?.[name] === 'function')) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Missing MCP dependencies');
      }
      let subject: McpSubject;
      try {
        const bearer = /^Bearer +([a-z0-9._~+/-]+=*)$/i.exec(req.headers.authorization ?? '')?.[1];
        if (!bearer || req.headersDistinct.authorization?.length !== 1) throw new CloudError('UNAUTHORIZED', 'Bearer required');
        subject = await credentials.authenticate(bearer);
        if (!subject || ![subject.credentialId, subject.credentialRevision, subject.authUserId, subject.appUserId,
          subject.projectId, subject.workspaceId, subject.workspaceMemberId].every(validId)) {
          throw new CloudError('UNAUTHORIZED', 'Incomplete subject');
        }
      } catch (error) {
        const denied = failure(error);
        if (denied.error.code === 'UNAUTHORIZED') charge();
        return reject(res, denied);
      }
      charge(subject.credentialId);
      // Match actual media types before buffering the body. The SDK only checks substrings.
      if (req.headersDistinct['content-type']?.length !== 1 || media(req.headers['content-type'] ?? '') !== 'application/json') {
        return protocolError(res, ErrorCode.ConnectionClosed, 'Expected application/json', 415);
      }
      const accept = (req.headers.accept ?? '').split(',')
        .filter(value => !/;\s*q\s*=\s*0(?:\.0*)?\s*(?:;|$)/i.test(value)).map(media);
      if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
        return protocolError(res, ErrorCode.ConnectionClosed, 'Expected JSON and event stream support', 406);
      }
      const version = req.headers['mcp-protocol-version'];
      if (version !== undefined && (typeof version !== 'string' || !SUPPORTED_PROTOCOL_VERSIONS.includes(version))) {
        return protocolError(res, ErrorCode.InvalidRequest, 'Unsupported protocol version');
      }
      let message: unknown;
      try {
        message = await body(req);
      } catch (error) {
        if (error instanceof CloudError) throw error;
        return protocolError(res, ErrorCode.ParseError, 'Invalid JSON');
      }
      if (Array.isArray(message)) return protocolError(res, ErrorCode.InvalidRequest, 'Expected a single message');
      const registry = createMcpRegistry({ subject, bindTool, resolveCredential: credentials.resolveCredential, handlers });
      const server = new Server({ name: 'opendesign', version: '1' }, { capabilities: { tools: {} } });
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      let listFailure: DesignMcpFailure | undefined;
      server.setRequestHandler(ListToolsRequestSchema, async () => {
        try {
          return { tools: (await registry.list()).map(name => tools[name]) };
        } catch (error) {
          listFailure = failure(error);
          throw new McpError(ErrorCode.InternalError, 'Tool discovery unavailable');
        }
      });
      server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
        const name = toolNames.find(tool => tool === params.name && typeof handlers[tool] === 'function');
        // Inspect the original keys because SDK normalization can discard fields such as "__proto__".
        const raw = (message as { params: Record<string, unknown> }).params;
        if (!name || Object.keys(raw).some(key => !['name', 'arguments', '_meta'].includes(key))) {
          throw new McpError(ErrorCode.InvalidParams, 'Invalid tool request');
        }
        try {
          return toolResult(await registry.call(name, raw.arguments ?? {}));
        } catch (error) {
          return toolResult(failure(error), true);
        }
      });
      try {
        await server.connect(transport);
        const headers = new Headers({ accept: 'application/json, text/event-stream', 'content-type': 'application/json' });
        if (typeof version === 'string') headers.set('mcp-protocol-version', version);
        const response = await transport.handleRequest(new Request(new URL(path, origin), { method: 'POST', headers }),
          { parsedBody: message });
        if (listFailure) return reject(res, listFailure);
        res.statusCode = response.status;
        if (response.status === 202) return res.end();
        const json = await response.json();
        // Redact SDK diagnostics, including schema errors raised before handler dispatch.
        if (json.error) {
          const invalidCall = json.error.code === ErrorCode.InternalError &&
            (message as { method?: unknown })?.method === 'tools/call' && !CallToolRequestSchema.safeParse(message).success;
          json.error = { code: invalidCall ? ErrorCode.InvalidParams : json.error.code, message: 'MCP protocol error' };
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(json));
      } finally {
        await server.close();
      }
    } catch (error) {
      if (!res.headersSent) reject(res, failure(error));
      else res.destroy();
    }
  };
}
