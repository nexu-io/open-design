import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIPv4 } from 'node:net';
import path from 'node:path';
import { rpc, releaseRegistry, modernMcpServer, type McpRpcOptions, type McpScopedTool } from '../mcp.ts';
import { resolveDefaultV2KernelMode } from '../shared/opendesign-kernel-tools.ts';
import { hasMcpEnvelope, loadModernMcpSdk, modernMcpVersion } from '../shared/mcp-modern.ts';
import {
  MCP_HTTP_PATH,
  MCP_TOKEN_PREFIX,
  buildRemoteMcpConfigs,
  normalizeMcpTokenLabel,
  isMcpTokenScope,
  type CreatedMcpToken,
  type McpHttpStatus,
  type McpTokenScope,
  type McpTokenSummary,
} from '../shared/mcp-http.ts';
import { createMcpClientState, type McpClientState } from '../shared/mcp-template-recommendations.ts';
import type { HostContext } from '../tracking/host.ts';
import { normalizeMcpCallerSurface, type McpCallerSurface } from '../tracking/tool-fields.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { allowedHosts, deploymentMode, resolvePublicOrigin } from './agent-runtimes.ts';
import { readSettings, writeSettings } from './settings-storage.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SESSIONS = 128;
const SESSION_TTL_MS = 30 * 60_000;
const VALID_MCP_TOKEN = /^om_mcp_[a-f0-9]{16,128}$/;
const PROTOCOL_VERSIONS = [modernMcpVersion, '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

type StoredMcpToken = {
  id: string;
  label: string;
  prefix: string;
  scope: McpTokenScope;
  tokenHash: string;
  createdAt: string;
  lastUsedAt?: string;
  revoked?: boolean;
};

type StoredTokensState = {
  tokens: StoredMcpToken[];
};

type McpHttpSession = {
  id: string;
  createdAt: number;
  lastActiveAt: number;
  connection: { selection: { sessionId?: string; projectId?: string } };
  clientState: McpClientState;
  streams: Set<ServerResponse>;
};

export type McpPhase1Invoker = (payload: {
  name: string;
  arguments: any;
  trackingHost: HostContext;
  trackingContext?: string;
  channel?: 'mcp_stdio' | 'mcp_http';
  callerSurface?: McpCallerSurface;
  readOnly?: boolean;
}) => Promise<any>;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function matchesBearer(header: string | undefined, credential: string | undefined): boolean {
  if (!header || !credential) return false;
  const received = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${credential}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (address === '::1') return true;
  const ipv4 = address?.replace(/^::ffff:/i, '') ?? '';
  return isIPv4(ipv4) && ipv4.startsWith('127.');
}

function isLocalPublicOrigin(origin: string | undefined): boolean {
  if (!origin?.trim()) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    return (protocol === 'http:' || protocol === 'https:')
      && (hostname === 'localhost' || hostname === '[::1]' || isLoopbackAddress(hostname));
  } catch {
    return false;
  }
}

export function isDirectLoopback(req: IncomingMessage): boolean {
  // Forwarding headers can require authentication, but can never grant local trust.
  return isLoopbackAddress(req.socket.remoteAddress)
    && isLoopbackAddress(req.socket.localAddress)
    && !Object.keys(req.headers).some(name => name === 'forwarded' || name === 'via'
      || name === 'x-real-ip' || name === 'cf-connecting-ip' || name.startsWith('x-forwarded-'));
}

function isLocalMcpListener(env: NodeJS.ProcessEnv): boolean {
  return deploymentMode(env) === 'local'
    && isLoopbackAddress(runtimeEnv.with(env).get('bindHost') || '127.0.0.1')
    && isLocalPublicOrigin(runtimeEnv.with(env).get('publicOrigin'));
}

function hasEntries(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function requiresAdmin(tool: McpScopedTool, rawArgs?: unknown): boolean {
  const args = (rawArgs ?? {}) as Record<string, unknown>;
  const params = (args.params ?? {}) as Record<string, unknown>;
  switch (tool.name) {
    case 'opendesign_publish':
    case 'openmotion_game_publish':
    case 'openmotion_game_wechat':
    case 'opendesign_automation':
      return true;
    case 'openmotion_design_project':
      return args.action === 'delete' || args.action === 'deploy' || args.action === 'unpublish';
    case 'opendesign_project_write':
      return args.studio === 'design' && args.action === 'restore_version';
    case 'openmotion_design_comments':
      return args.action === 'delete';
    case 'openmotion_manage_project':
      return args.action === 'delete' || (args.action === 'comments' && args.operation === 'delete');
    case 'opendesign_studio_action':
      return args.studio === 'design' && args.action === 'comments'
        && (params.subAction === 'delete' || params.action === 'delete');
    case 'openmotion_design_edit':
      return args.action === 'restore_version' || hasEntries(args.deletes);
    case 'openmotion_game_write_files':
      return hasEntries(args.deletePaths) || args.replaceAll === true;
    case 'opendesign_file_write':
      return hasEntries(args.deletes) || hasEntries(params.deletePaths) || params.replaceAll === true;
    case 'opendesign_asset_write':
      return args.action === 'brand_kit_write' && (args.operation === 'remove' || params.operation === 'remove');
    case 'openmotion_assets':
    case 'openmotion_assets_use':
    case 'openmotion_asset_manage': {
      const webPublish = args.webPublish as { command?: unknown } | undefined;
      return (args.action === 'web_publish' && webPublish?.command !== 'status' && webPublish?.command !== 'list')
        || args.action === 'trigger' || args.action === 'batch'
        || (args.action === 'brand_kit' && (args.brandKit as { operation?: unknown } | undefined)?.operation === 'remove');
    }
    default:
      return false;
  }
}

function scopeAllowsTool(scope: McpTokenScope, tool: McpScopedTool, args?: unknown): boolean {
  return scope === 'admin' || tool.annotations?.readOnlyHint === true
    || (scope === 'write' && !requiresAdmin(tool, args));
}

// These tools have callable read actions even though their discovery hints describe
// the most consequential action. Keep them discoverable without granting mutation.
const toolsWithReadActions = new Set([
  'opendesign_publish',
  'opendesign_studio_action',
  'openmotion_asset_manage',
  'openmotion_game_customize',
  'openmotion_game_tune',
  'openmotion_game_wechat',
]);

function sendJson(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

async function readJsonPayload(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw Object.assign(new Error('MCP request body exceeds 2 MiB limit'), { statusCode: 413 });
    }
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

export class McpTokenStore {
  readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();
  private statePromise: Promise<StoredTokensState> | null = null;
  private lastTouch = new Map<string, number>();

  constructor(directoryPath: string) {
    this.file = path.join(directoryPath, 'agents/mcp-tokens.json');
  }

  private load(): Promise<StoredTokensState> {
    if (!this.statePromise) {
      this.statePromise = readSettings<Partial<StoredTokensState>>(this.file, { tokens: [] }).then(raw => ({
        tokens: Array.isArray(raw.tokens) ? structuredClone(raw.tokens) : [],
      }));
    }
    return this.statePromise;
  }

  private mutate<T>(fn: (state: StoredTokensState) => Promise<T> | T): Promise<T> {
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        const state = await this.load();
        const result = await fn(state);
        await writeSettings(this.file, state);
        return result;
      });
    this.queue = task.catch(() => {});
    return task;
  }

  async list(): Promise<McpTokenSummary[]> {
    const state = await this.load();
    return state.tokens
      .filter(token => !token.revoked && isMcpTokenScope(token.scope))
      .map(token => ({
        id: token.id,
        label: token.label,
        prefix: token.prefix,
        scope: token.scope,
        createdAt: token.createdAt,
        ...(token.lastUsedAt ? { lastUsedAt: token.lastUsedAt } : {}),
      }));
  }

  async create(
    labelInput: unknown,
    scopeInput: unknown,
    endpoint: string,
  ): Promise<CreatedMcpToken> {
    const label = normalizeMcpTokenLabel(labelInput);
    const scope = scopeInput === undefined ? 'read' : scopeInput;
    if (!isMcpTokenScope(scope)) throw new Error('MCP token scope must be read, write, or admin');
    const rawToken = `${MCP_TOKEN_PREFIX}${randomBytes(24).toString('hex')}`;
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const prefix = rawToken.slice(0, 14);

    await this.mutate(state => {
      state.tokens.unshift({
        id,
        label,
        prefix,
        scope,
        tokenHash: sha256Hex(rawToken),
        createdAt,
      });
      if (state.tokens.length > 100) {
        const active = state.tokens.filter(t => !t.revoked);
        const revoked = state.tokens.filter(t => t.revoked).slice(0, Math.max(0, 100 - active.length));
        state.tokens = [...active, ...revoked].slice(0, 100);
      }
    });

    return {
      token: rawToken,
      summary: { id, label, prefix, scope, createdAt },
      endpoint,
      configs: buildRemoteMcpConfigs(endpoint, rawToken),
    };
  }

  async revoke(tokenId: string): Promise<{ ok: true }> {
    await this.mutate(state => {
      const target = state.tokens.find(t => t.id === tokenId && !t.revoked);
      if (!target) throw new Error('MCP token not found');
      target.revoked = true;
    });
    this.lastTouch.delete(tokenId);
    return { ok: true };
  }

  async verify(authHeader: string | undefined): Promise<{ id: string; label: string; scope: McpTokenScope }> {
    const match = typeof authHeader === 'string' ? authHeader.match(/^Bearer\s+([^\s]+)$/i) : null;
    const raw = match?.[1]?.trim() ?? '';
    if (!VALID_MCP_TOKEN.test(raw)) {
      throw new Error('Invalid MCP Bearer token');
    }
    const candidateDigest = Buffer.from(sha256Hex(raw), 'hex');
    const state = await this.load();
    let matched: StoredMcpToken | undefined;
    for (const token of state.tokens) {
      if (token.revoked) continue;
      const storedDigest = Buffer.from(token.tokenHash, 'hex');
      if (storedDigest.length === candidateDigest.length && timingSafeEqual(storedDigest, candidateDigest)) {
        matched = token;
        break;
      }
    }
    if (!matched || !isMcpTokenScope(matched.scope)) {
      throw new Error('Invalid MCP Bearer token');
    }

    const nowMs = Date.now();
    if (nowMs - (this.lastTouch.get(matched.id) ?? 0) > 15_000) {
      this.lastTouch.set(matched.id, nowMs);
      const tokenId = matched.id;
      void this.mutate(st => {
        const entry = st.tokens.find(t => t.id === tokenId && !t.revoked);
        if (entry) entry.lastUsedAt = new Date(nowMs).toISOString();
      }).catch(() => {});
    }

    return { id: matched.id, label: matched.label, scope: matched.scope };
  }
}

export class McpHttpGateway {
  readonly store: WorkspaceStore;
  readonly tokenStore: McpTokenStore;
  readonly key: string;
  private sessions = new Map<string, McpHttpSession>();
  private openStreams = new Set<ServerResponse>();
  private sweepTimer: ReturnType<typeof setInterval>;

  constructor(store: WorkspaceStore) {
    this.store = store;
    this.key = path.resolve((store.workspaceStore ?? store).directory);
    this.tokenStore = new McpTokenStore(this.key);
    this.sweepTimer = setInterval(() => this.pruneExpiredSessions(), 5 * 60_000);
    this.sweepTimer.unref();
  }

  isAuthRequired(env: NodeJS.ProcessEnv = process.env): boolean {
    return !isLocalMcpListener(env) || runtimeEnv.with(env).get('mcpRequireAuth') === '1';
  }

  canManageTokens(req: IncomingMessage, options: {
    editorToken?: string;
    mcpManagementToken?: string;
    requireCredential?: boolean;
    env?: NodeJS.ProcessEnv;
  } = {}): boolean {
    const { editorToken, mcpManagementToken, env } = options;
    return matchesBearer(req.headers.authorization, editorToken)
      || matchesBearer(req.headers.authorization, mcpManagementToken)
      || (!options.requireCredential && !this.isAuthRequired(env) && isDirectLoopback(req));
  }

  async status(fallbackOrigin: string, env: NodeJS.ProcessEnv = process.env): Promise<McpHttpStatus> {
    this.pruneExpiredSessions();
    const publicOrigin = resolvePublicOrigin(fallbackOrigin, env);
    const publicEndpoint = `${publicOrigin}${MCP_HTTP_PATH}`;
    const tokens = await this.tokenStore.list();
    return {
      endpoint: `${fallbackOrigin}${MCP_HTTP_PATH}`,
      publicEndpoint,
      authRequired: this.isAuthRequired(env),
      activeSessions: this.sessions.size,
      protocolVersions: PROTOCOL_VERSIONS,
      tokens,
      configs: buildRemoteMcpConfigs(publicEndpoint),
    };
  }

  private pruneExpiredSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (now - session.lastActiveAt > SESSION_TTL_MS && session.streams.size === 0) {
        this.sessions.delete(id);
      }
    }
  }

  private createSession(): McpHttpSession {
    this.pruneExpiredSessions();
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) {
        const evicted = this.sessions.get(oldestKey);
        if (evicted) {
          for (const stream of evicted.streams) {
            if (!stream.destroyed) stream.end();
          }
        }
        this.sessions.delete(oldestKey);
      }
    }
    const now = Date.now();
    const session: McpHttpSession = {
      id: randomUUID(),
      createdAt: now,
      lastActiveAt: now,
      connection: { selection: {} },
      clientState: createMcpClientState(),
      streams: new Set(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  private checkOrigin(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): boolean {
    const originHeader = req.headers.origin;
    if (!originHeader) return true;
    try {
      const originUrl = new URL(originHeader);
      const allowed = allowedHosts(env);
      const hostName = originUrl.hostname.toLowerCase();
      if (allowed.has(hostName)) return true;
      const reqHost = req.headers.host;
      return Boolean(reqHost && originUrl.host.toLowerCase() === reqHost.toLowerCase());
    } catch {
      return false;
    }
  }

  private async authenticate(
    req: IncomingMessage,
    editorToken?: string,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<{ scope: McpTokenScope; tokenId?: string }> {
    const authHeader = req.headers.authorization;
    if (authHeader !== undefined) {
      if (matchesBearer(authHeader, editorToken)) {
        return { scope: 'admin' };
      }
      const verified = await this.tokenStore.verify(authHeader);
      return { scope: verified.scope, tokenId: verified.id };
    }
    if (this.isAuthRequired(env) || !isDirectLoopback(req)) {
      throw new Error('MCP Bearer token required');
    }
    return { scope: 'read' };
  }

  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    options: { invokePhase1: McpPhase1Invoker; editorToken?: string; previewOrigin?: string; env?: NodeJS.ProcessEnv },
  ): Promise<void> {
    const env = options.env ?? process.env;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        Allow: 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method, Mcp-Name, X-OpenGame-Caller-Surface, Accept',
        'Access-Control-Expose-Headers': 'Mcp-Session-Id',
      });
      res.end();
      return;
    }

    if (!this.checkOrigin(req, env)) {
      sendJson(res, 403, { error: 'Origin not allowed for MCP endpoint' });
      return;
    }

    const kernelMode: 'legacy' | 'v2' = resolveDefaultV2KernelMode(env);
    let auth: { scope: McpTokenScope; tokenId?: string };
    try {
      auth = await this.authenticate(req, options.editorToken, env);
    } catch (error) {
      sendJson(
        res,
        401,
        { error: error instanceof Error ? error.message : 'Unauthorized' },
        { 'WWW-Authenticate': `Bearer realm="${kernelMode === 'v2' ? 'OpenDesign MCP' : 'OpenMotion MCP'}"` },
      );
      return;
    }

    const callerSurfaceHeader = req.headers['x-opengame-caller-surface'];
    const callerSurface = normalizeMcpCallerSurface(Array.isArray(callerSurfaceHeader) ? callerSurfaceHeader[0] : callerSurfaceHeader);
    const rpcOptions: McpRpcOptions = {
      canListTool: tool => scopeAllowsTool(auth.scope, tool) || toolsWithReadActions.has(tool.name),
      authorizeToolCall: (tool, args) => {
        if (!scopeAllowsTool(auth.scope, tool, args)) {
          throw Object.assign(
            new Error(`MCP_SCOPE_FORBIDDEN: Token scope "${auth.scope}" cannot invoke "${tool.name}"`),
            { jsonRpcCode: -32003 },
          );
        }
      },
      transport: 'http',
      ...(auth.scope === 'read' ? { readOnly: true } : {}),
      ...(callerSurface ? { callerSurface } : {}),
      previewOrigin: options.previewOrigin,
      callPhase1: options.invokePhase1,
      kernelMode,
    };
    const modernHeader = req.headers['mcp-protocol-version'];
    const claimsModern = typeof modernHeader === 'string' && modernHeader >= modernMcpVersion;
    const sendModern = async (payload?: unknown) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        for (const entry of Array.isArray(value) ? value : [value]) {
          if (entry !== undefined) headers.append(name, entry);
        }
      }
      const request = new Request('http://localhost' + MCP_HTTP_PATH, { method: req.method, headers });
      const sdk = await loadModernMcpSdk();
      const reply = await sdk.runModernMcpHttp(request, payload, () => modernMcpServer(sdk, this.store, rpcOptions));
      res.writeHead(reply.status, { ...reply.headers, 'cache-control': 'no-store' });
      res.end(reply.body);
    };
    if (claimsModern && req.method !== 'POST') {
      await sendModern();
      return;
    }

    const sessionHeader = req.headers['mcp-session-id'];
    const requestedSessionId = typeof sessionHeader === 'string' ? sessionHeader.trim() : '';

    if (req.method === 'DELETE') {
      if (!requestedSessionId || !this.sessions.has(requestedSessionId)) {
        res.writeHead(404);
        res.end();
        return;
      }
      const session = this.sessions.get(requestedSessionId)!;
      for (const stream of session.streams) {
        this.openStreams.delete(stream);
        if (!stream.destroyed) stream.end();
      }
      session.streams.clear();
      this.sessions.delete(requestedSessionId);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET') {
      let session: McpHttpSession | undefined;
      if (requestedSessionId) {
        session = this.sessions.get(requestedSessionId);
        if (!session) {
          sendJson(res, 404, { error: 'MCP session not found' });
          return;
        }
        session.lastActiveAt = Date.now();
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...(session ? { 'Mcp-Session-Id': session.id } : {}),
      });
      this.openStreams.add(res);
      session?.streams.add(res);
      res.write(`event: ready\ndata: ${JSON.stringify({ sessionId: session?.id ?? null, transport: 'streamable-http' })}\n\n`);
      const timer = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
          clearInterval(timer);
          return;
        }
        res.write(': ping\n\n');
      }, 20_000);
      timer.unref();
      const cleanupStream = () => {
        clearInterval(timer);
        this.openStreams.delete(res);
        session?.streams.delete(res);
      };
      res.once('close', cleanupStream);
      res.once('error', cleanupStream);
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed; use POST, GET, or DELETE' });
      return;
    }

    let payload: unknown;
    try {
      payload = await readJsonPayload(req);
    } catch (error: any) {
      if (error?.statusCode === 413) {
        sendJson(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32000, message: error.message } });
        return;
      }
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }

    if (claimsModern || (Array.isArray(payload) ? payload.some(hasMcpEnvelope) : hasMcpEnvelope(payload))) {
      await sendModern(payload);
      return;
    }

    const isBatch = Array.isArray(payload);
    const messages: unknown[] = Array.isArray(payload) ? payload : [payload];
    if (isBatch && messages.length === 0) {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
      return;
    }

    let session: McpHttpSession | undefined;
    if (requestedSessionId) {
      session = this.sessions.get(requestedSessionId);
      if (!session) {
        sendJson(res, 404, { error: 'MCP session not found' });
        return;
      }
      session.lastActiveAt = Date.now();
    } else if (messages.some(msg => msg && typeof msg === 'object' && (msg as any).method === 'initialize')) {
      session = this.createSession();
    }

    const responses: any[] = [];
    for (const msg of messages) {
      const reply = await rpc(
        msg,
        this.store,
        releaseRegistry,
        session?.connection,
        session?.clientState,
        rpcOptions,
      );
      if (reply !== null) responses.push(reply);
    }

    const responseHeaders: Record<string, string> = session ? { 'Mcp-Session-Id': session.id } : {};
    if (responses.length === 0) {
      res.writeHead(202, responseHeaders);
      res.end();
      return;
    }

    const resultPayload = isBatch ? responses : responses[0];
    const accept = String(req.headers.accept || '');
    const prefersSse = accept.includes('text/event-stream') && !accept.includes('application/json');
    if (prefersSse) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        ...responseHeaders,
      });
      res.end(`event: message\ndata: ${JSON.stringify(resultPayload)}\n\n`);
      return;
    }

    sendJson(res, 200, resultPayload, responseHeaders);
  }

  async close(): Promise<void> {
    clearInterval(this.sweepTimer);
    for (const stream of this.openStreams) {
      if (!stream.destroyed) stream.end();
    }
    this.openStreams.clear();
    this.sessions.clear();
    if (gateways.get(this.key) === this) {
      gateways.delete(this.key);
    }
  }
}

const gateways = new Map<string, McpHttpGateway>();
export function mcpHttpFor(store: WorkspaceStore): McpHttpGateway {
  const rootStore = store.workspaceStore ?? store;
  const key = path.resolve(rootStore.directory);
  let gateway = gateways.get(key);
  if (!gateway) {
    gateway = new McpHttpGateway(rootStore);
    gateways.set(key, gateway);
  }
  return gateway;
}
