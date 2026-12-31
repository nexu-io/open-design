import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { Redis } from 'ioredis';
import {
  WebStandardStreamableHTTPServerTransport,
  createMcpHandler,
  isInitializeRequest,
  isJsonContentType,
  readRequestBody,
  validateHostHeader,
  validateOriginHeader,
  type AuthInfo,
  type RequestId,
  type ServerEvent,
  type ServerEventBus,
} from '@modelcontextprotocol/server';
import {
  createMcpBearerAuthMiddleware,
  getAuthContext,
  type AuthEnv,
  type AuthMiddlewareDeps,
} from '../auth/middleware.ts';
import {
  isAllowedHttpsHost,
  isAllowedNativeAppScheme,
  parseAllowedHttpsHosts,
} from '../auth/oauth21.ts';
import { readPilotShelfRevisions, type PilotShelfRevisions } from '../auth/pilot-turn-token.ts';
import type { EventBus } from '../contracts/events.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { hasMcpEnvelope, modernMcpVersion } from '../../shared/mcp-modern.ts';
import type { AppConfig } from '../infra/config.ts';
import {
  mcpEventsChannel,
  mcpSessionKey,
  type RateLimiter,
  type RedisEventBus,
} from '../infra/redis.ts';
import {
  createPerRequestMcpServer,
  detectMcpAppsUiSupport,
  loadOptionalTemplatePresentation,
  type McpSessionState,
} from './server.ts';
import type { ExternalGameProjectTool } from '../services/external-game-projects.ts';
import type { Logger } from '../infra/logger.ts';
import type { McpToolDispatcher } from './tool-dispatcher.ts';

export const DEFAULT_MCP_SESSION_TTL_SEC = 86_400; // 24 hours
export const DEFAULT_MCP_MAX_BODY_BYTES = 10_485_760; // 10 MiB (supports 8 MiB openmotion_edit_project + envelope)
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

// ---------------------------------------------------------------------------
// Redis-Backed Multi-Replica `Mcp-Session-Id` Store (Zero Sticky Sessions)
// ---------------------------------------------------------------------------

type SessionOwner = Pick<AuthContext, 'workspaceId' | 'userId'>;
type Selection = { projectId: string; sessionId: string };
type RequestSession = McpSessionState & { requestRevision: number };

export interface McpSessionStore {
  /** Atomically touch an owned session and order concurrent POSTs across replicas. */
  beginRequest(sessionId: string, owner: SessionOwner): Promise<RequestSession | null>;
  /** Only apply a selection if its session still exists and no newer selection has won. */
  bindSelection(session: RequestSession, selection: Selection): Promise<void>;
  get(sessionId: string): Promise<McpSessionState | null>;
  set(state: McpSessionState, ttlSec?: number): Promise<void>;
  delete(sessionId: string): Promise<boolean>;
}

// Read and patch the live value in one Redis operation. A ping advances requestRevision
// but leaves selectionRevision alone, so it cannot suppress an in-flight selection.
const BEGIN_REQUEST = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local ok, state = pcall(cjson.decode, raw)
if not ok or type(state) ~= 'table' then return nil end
if state.workspaceId ~= ARGV[1] or state.userId ~= ARGV[2] then return nil end
state.requestRevision = (state.requestRevision or 0) + 1
state.lastSeenAt = tonumber(ARGV[3])
local updated = cjson.encode(state)
redis.call('SET', KEYS[1], updated, 'EX', ARGV[4])
return updated
`;

const BIND_SELECTION = `
local raw = redis.call('GET', KEYS[1])
if not raw then return end
local state = cjson.decode(raw)
local revision = tonumber(ARGV[1])
if (state.selectionRevision or 0) >= revision then return end
state.selectionRevision = revision
state.boundProjectId = ARGV[2]
state.boundSessionId = ARGV[3]
redis.call('SET', KEYS[1], cjson.encode(state), 'KEEPTTL')
`;

type SessionRedis = Pick<Redis, 'get' | 'set' | 'del' | 'eval'>;

export class RedisMcpSessionStore implements McpSessionStore {
  private readonly redis: SessionRedis;
  private readonly defaultTtlSec: number;

  constructor(
    redis: SessionRedis,
    defaultTtlSec = DEFAULT_MCP_SESSION_TTL_SEC,
  ) {
    this.redis = redis;
    this.defaultTtlSec = defaultTtlSec;
  }

  async beginRequest(sessionId: string, owner: SessionOwner): Promise<RequestSession | null> {
    let key: string;
    try {
      key = mcpSessionKey(sessionId);
    } catch {
      return null;
    }
    const raw = await this.redis.eval(BEGIN_REQUEST, 1, key, owner.workspaceId, owner.userId,
      Date.now(), Math.max(60, Math.floor(this.defaultTtlSec)));
    return typeof raw === 'string' ? JSON.parse(raw) as RequestSession : null;
  }

  async bindSelection(session: RequestSession, selection: Selection): Promise<void> {
    await this.redis.eval(BIND_SELECTION, 1, mcpSessionKey(session.sessionId),
      session.requestRevision, selection.projectId, selection.sessionId);
  }

  async get(sessionId: string): Promise<McpSessionState | null> {
    let key: string;
    try {
      key = mcpSessionKey(sessionId);
    } catch {
      return null;
    }
    const raw = await this.redis.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as McpSessionState;
    } catch {
      return null;
    }
  }

  async set(state: McpSessionState, ttlSec = this.defaultTtlSec): Promise<void> {
    const key = mcpSessionKey(state.sessionId);
    await this.redis.set(key, JSON.stringify(state), 'EX', Math.max(60, Math.floor(ttlSec)));
  }

  async delete(sessionId: string): Promise<boolean> {
    let key: string;
    try {
      key = mcpSessionKey(sessionId);
    } catch {
      return false;
    }
    const deleted = await this.redis.del(key);
    return deleted > 0;
  }
}

export class InMemoryMcpSessionStore implements McpSessionStore {
  private readonly map = new Map<string, {
    state: McpSessionState;
    expiresAt: number;
    requestRevision: number;
    selectionRevision: number;
  }>();
  private readonly defaultTtlSec: number;

  constructor(defaultTtlSec = DEFAULT_MCP_SESSION_TTL_SEC) {
    this.defaultTtlSec = defaultTtlSec;
  }

  private liveEntry(sessionId: string) {
    const entry = this.map.get(sessionId);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.map.delete(sessionId);
      return null;
    }
    return entry;
  }

  async get(sessionId: string): Promise<McpSessionState | null> {
    const entry = this.liveEntry(sessionId);
    return entry && { ...entry.state };
  }

  async beginRequest(sessionId: string, owner: SessionOwner): Promise<RequestSession | null> {
    const entry = this.liveEntry(sessionId);
    if (!entry || entry.state.workspaceId !== owner.workspaceId || entry.state.userId !== owner.userId) return null;
    entry.state.lastSeenAt = Date.now();
    entry.expiresAt = entry.state.lastSeenAt + Math.max(1, this.defaultTtlSec) * 1000;
    return { ...entry.state, requestRevision: ++entry.requestRevision };
  }

  async bindSelection(session: RequestSession, selection: Selection): Promise<void> {
    const entry = this.liveEntry(session.sessionId);
    if (!entry || entry.selectionRevision >= session.requestRevision) return;
    entry.selectionRevision = session.requestRevision;
    entry.state.boundProjectId = selection.projectId;
    entry.state.boundSessionId = selection.sessionId;
  }

  async set(state: McpSessionState, ttlSec = this.defaultTtlSec): Promise<void> {
    this.map.set(state.sessionId, {
      state: { ...state },
      requestRevision: 0,
      selectionRevision: 0,
      expiresAt: Date.now() + Math.max(1, ttlSec) * 1000,
    });
  }

  async delete(sessionId: string): Promise<boolean> {
    return this.map.delete(sessionId);
  }
}

// ---------------------------------------------------------------------------
// RedisEventBus Bridge for MCP `ServerEventBus` & SSE Streams
// ---------------------------------------------------------------------------

export type McpEventBusPort = EventBus;

/**
 * Adapts `src/infra/redis.ts`'s `RedisEventBus` onto `@modelcontextprotocol/server`'s
 * `ServerEventBus` interface scoped to a tenant's MCP session channel.
 */
export class RedisMcpServerEventBus implements ServerEventBus {
  private readonly eventBus: McpEventBusPort;
  private readonly channel: string;

  constructor(eventBus: Pick<RedisEventBus, 'publish' | 'subscribe'>, workspaceId: string, sessionId: string) {
    this.eventBus = eventBus;
    this.channel = mcpEventsChannel(workspaceId, sessionId);
  }

  publish(event: ServerEvent): void {
    void this.eventBus.publish(this.channel, event).catch(() => {});
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    let active = true;
    let releasePromise: Promise<() => Promise<void>> | null = null;
    releasePromise = this.eventBus.subscribe(this.channel, (payload) => {
      if (!active || !payload || typeof payload !== 'object') return;
      listener(payload as ServerEvent);
    });
    return () => {
      active = false;
      if (releasePromise) {
        void releasePromise.then((unsubscribe) => unsubscribe()).catch(() => {});
      }
    };
  }
}

// ---------------------------------------------------------------------------
// Host / Origin Security & Streamable HTTP Handler
// ---------------------------------------------------------------------------

export function buildAllowedHostnames(publicOrigin: string, extraHosts: readonly string[] = []): string[] {
  const hosts = new Set<string>(extraHosts.map((h) => h.trim()).filter(Boolean));
  try {
    const parsed = new URL(publicOrigin);
    hosts.add(parsed.hostname);
    if (LOOPBACK_HOSTS.has(parsed.hostname)) {
      hosts.add('localhost');
      hosts.add('127.0.0.1');
      hosts.add('[::1]');
    }
  } catch {
    hosts.add('localhost');
    hosts.add('127.0.0.1');
  }
  return [...hosts];
}

function toSdkAuthInfo(auth: AuthContext): AuthInfo {
  return {
    token: auth.tokenId ?? auth.authMethod,
    clientId: auth.clientId ?? auth.userId,
    scopes: [...auth.scopes],
    extra: {
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      clientId: auth.clientId ?? null,
      role: auth.role,
      authMode: auth.authMode,
      authMethod: auth.authMethod,
      entry: auth.entry ?? 'mcp',
    },
  };
}

/**
 * Reads the Shelf revisions Pilot committed before this MCP call. Only Pilot turns carry them. Returns undefined when
 * no revision header is sent and null when one is malformed.
 */
function readShelfRevisions(request: Request, auth: AuthContext): PilotShelfRevisions | null | undefined {
  if (auth.authMethod !== 'pilot_turn') return undefined;
  return readPilotShelfRevisions(request.headers);
}

// A POST can return private tool results, including temporary transfer URLs.
function applyMcpResponsePolicy(request: Request, response: Response): Response {
  if (request.method === 'POST') response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

function jsonRpcErrorResponse(status: number, code: number, message: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    },
  );
}

/**
 * Ensures the request passed into `@modelcontextprotocol/server`'s `WebStandardStreamableHTTPServerTransport`
 * carries a compatible `Accept` header even when minimal HTTP clients send only `Accept: application/json`.
 */
function normalizeStreamableHttpRequest(request: Request): Request {
  const accept = request.headers.get('accept') ?? '';
  const hasJson = accept.includes('application/json') || accept.includes('*/*');
  const hasSse = accept.includes('text/event-stream');
  if (hasJson && hasSse) return request;

  const headers = new Headers(request.headers);
  headers.set('accept', 'application/json, text/event-stream');
  return new Request(request.url, {
    method: request.method,
    signal: request.signal,
    headers,
  });
}

export interface McpHttpTransportDeps {
  config: AppConfig;
  dispatcher: McpToolDispatcher;
  externalGameTool?: ExternalGameProjectTool;
  sessionStore: McpSessionStore;
  eventBus?: McpEventBusPort;
  rateLimiter?: Pick<RateLimiter, 'consume'>;
  logger?: Logger;
  extraAllowedHosts?: readonly string[];
  sseKeepAliveMs?: number;
}

export function isAllowedMcpOrigin(
  originHeader: string,
  allowedHosts: readonly string[],
  allowedHttpsOrigins: readonly string[],
): boolean {
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol === 'http:') {
    if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return true;
    return validateOriginHeader(trimmed, [...allowedHosts]).ok;
  }
  if (parsed.protocol === 'https:') {
    if (validateOriginHeader(trimmed, [...allowedHosts]).ok) return true;
    return isAllowedHttpsHost(parsed.hostname, allowedHttpsOrigins);
  }
  if (isAllowedNativeAppScheme(parsed.protocol)) {
    return parsed.hostname.length > 0 || (parsed.pathname.length > 0 && parsed.pathname !== '/');
  }
  return false;
}

const PILOT_MCP_HANDSHAKE_METHODS = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'resources/list',
  'prompts/list',
]);
const EXTERNAL_MCP_RATE_LIMIT_PER_MIN = 120;
const PILOT_MCP_RATE_LIMIT_PER_MIN = 600;
const PILOT_MCP_HANDSHAKE_LIMIT_PER_MIN = 600;

function isPilotLifecycleEnvelope(parsedBody: unknown): boolean {
  const messages = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
  return (
    messages.length > 0
    && messages.every(
      (msg) =>
        Boolean(msg)
        && typeof msg === 'object'
        && typeof (msg as { method?: unknown }).method === 'string'
        && PILOT_MCP_HANDSHAKE_METHODS.has((msg as { method: string }).method),
    )
  );
}

interface InFlightSession {
  requests: Map<RequestId, AbortController>;
  stopListening?: () => void;
}

function abortRequests(requests: InFlightSession['requests'], payload: unknown, reason?: string) {
  if (!payload || typeof payload !== 'object') return;
  if ('sessionDeleted' in payload && payload.sessionDeleted === true) {
    for (const controller of requests.values()) controller.abort();
  } else if ('requestId' in payload) {
    const { requestId } = payload;
    if (typeof requestId === 'string' || typeof requestId === 'number') requests.get(requestId)?.abort(reason);
  }
}

function mcpCancelChannel(sessionId: string): string {
  return `om:mcp:cancel:${sessionId}`;
}

export class McpStreamableHttpHandler {
  private readonly deps: McpHttpTransportDeps;
  // Session ownership is checked before registration and cancellation. Each POST has its own SDK server.
  private readonly inFlight = new Map<string, InFlightSession>();
  private readonly allowedHosts: string[];
  private readonly allowedHttpsOrigins: string[];
  private readonly maxBodyBytes: number;
  private readonly sseKeepAliveMs: number;

  constructor(deps: McpHttpTransportDeps) {
    this.deps = deps;
    this.allowedHosts = buildAllowedHostnames(
      deps.config.APP_PUBLIC_ORIGIN,
      deps.extraAllowedHosts,
    );
    this.allowedHttpsOrigins = parseAllowedHttpsHosts(deps.config.OAUTH_DCR_ALLOWED_HTTPS_HOSTS);
    this.maxBodyBytes = deps.config.MCP_MAX_BODY_BYTES ?? DEFAULT_MCP_MAX_BODY_BYTES;
    this.sseKeepAliveMs = deps.sseKeepAliveMs ?? 15_000;
  }

  private listenForCancellations(sessionId: string, requests: InFlightSession['requests']) {
    const { eventBus, logger } = this.deps;
    if (!eventBus) return;
    const controller = new AbortController();
    const { signal } = controller;
    const subscription = eventBus.subscribe(mcpCancelChannel(sessionId), payload => {
      abortRequests(requests, payload);
    }, { signal }).catch(() => {
      if (!signal.aborted) logger?.warn('mcp_cancel_subscribe_failed');
      return undefined;
    });
    // A DELETE published before SUBSCRIBE was acknowledged could not reach this replica.
    // Check once after registration without delaying dispatch or subscription cleanup.
    void subscription.then(async unsubscribe => {
      if (unsubscribe && !signal.aborted && !await this.deps.sessionStore.get(sessionId)) {
        abortRequests(requests, { sessionDeleted: true });
      }
    }).catch(() => logger?.warn('mcp_session_recheck_failed'));
    return () => {
      // Detach before Redis ACK, and release even for buses that ignore the signal.
      controller.abort();
      void subscription.then(unsubscribe => unsubscribe?.()).catch(() => logger?.warn('mcp_cancel_unsubscribe_failed'));
    };
  }

  private trackRequest(sessionId: string, id: RequestId) {
    let session = this.inFlight.get(sessionId);
    if (!session) {
      const requests = new Map<RequestId, AbortController>();
      session = { requests, stopListening: this.listenForCancellations(sessionId, requests) };
      this.inFlight.set(sessionId, session);
    }
    const { requests, stopListening } = session;
    if (requests.has(id)) throw new Error('Duplicate in-flight MCP request ID');
    const controller = new AbortController();
    requests.set(id, controller);
    return {
      signal: controller.signal,
      release: () => {
        requests.delete(id);
        if (requests.size) return;
        this.inFlight.delete(sessionId);
        stopListening?.();
      },
    };
  }

  private async cancelRequests(sessionId: string, payload: { requestId: RequestId } | { sessionDeleted: true }, reason?: string) {
    const session = this.inFlight.get(sessionId);
    if (session) abortRequests(session.requests, payload, reason);
    try {
      await this.deps.eventBus?.publish(mcpCancelChannel(sessionId), payload);
    } catch {
      this.deps.logger?.warn('mcp_cancel_publish_failed');
    }
  }

  private validateHeaders(request: Request): Response | null {
    const hostHeader = request.headers.get('host');
    if (hostHeader !== null) {
      const hostResult = validateHostHeader(hostHeader, this.allowedHosts);
      if (hostResult.ok === false) {
        const msg = 'message' in hostResult ? hostResult.message : 'Invalid Host header';
        return jsonRpcErrorResponse(403, -32000, `Forbidden Host header: ${msg}`);
      }
    }

    const originHeader = request.headers.get('origin');
    if (originHeader !== null) {
      if (!isAllowedMcpOrigin(originHeader, this.allowedHosts, this.allowedHttpsOrigins)) {
        return jsonRpcErrorResponse(
          403,
          -32000,
          `Forbidden Origin header: Origin "${originHeader}" is not allowed`,
        );
      }
    }
    return null;
  }

  private async loadOwnedSession(
    sessionId: string,
    auth: AuthContext,
  ): Promise<McpSessionState | null> {
    const state = await this.deps.sessionStore.get(sessionId);
    if (!state) return null;
    // Strict multi-tenant owner binding: cross-workspace or cross-user replay returns 404.
    if (state.workspaceId !== auth.workspaceId || state.userId !== auth.userId) {
      return null;
    }
    return state;
  }

  async handle(request: Request, auth: AuthContext, options?: { synthetic?: boolean }): Promise<Response> {
    return applyMcpResponsePolicy(request, await this.dispatchRequest(request, auth, options));
  }

  private async dispatchRequest(request: Request, auth: AuthContext, options?: { synthetic?: boolean }): Promise<Response> {
    const headerRejection = this.validateHeaders(request);
    if (headerRejection) return headerRejection;

    const method = request.method.toUpperCase();
    const parsedBody = method === 'POST' ? await this.readPostBody(request) : undefined;
    if (this.deps.rateLimiter) {
      // A JSON-RPC envelope can carry multiple messages. A single tool call may itself edit several files.
      const cost = Array.isArray(parsedBody) ? Math.max(1, parsedBody.length) : 1;
      const isPilotTurn = auth.authMethod === 'pilot_turn';
      const isPilotHandshake = isPilotTurn && !(parsedBody instanceof Response) && isPilotLifecycleEnvelope(parsedBody);
      const bucketKey = isPilotHandshake
        ? `mcp:pilot-handshake:${auth.workspaceId}`
        : isPilotTurn
          ? `mcp:pilot:${auth.workspaceId}`
          : `mcp:${auth.workspaceId}`;
      const limit = isPilotHandshake
        ? PILOT_MCP_HANDSHAKE_LIMIT_PER_MIN
        : isPilotTurn
          ? PILOT_MCP_RATE_LIMIT_PER_MIN
          : EXTERNAL_MCP_RATE_LIMIT_PER_MIN;
      const rl = await this.deps.rateLimiter.consume(bucketKey, limit, 60_000, cost);
      if (!rl.allowed) {
        const res = jsonRpcErrorResponse(429, -32000, 'MCP rate limit exceeded');
        res.headers.set('Retry-After', String(rl.retryAfterSec));
        return res;
      }
    }

    if (parsedBody instanceof Response) return parsedBody;
    if (method === 'POST') return this.handlePost(request, auth, parsedBody, options?.synthetic === true);
    if (method === 'GET') return this.handleGet(request, auth);
    if (method === 'DELETE') return this.handleDelete(request, auth);

    const res = jsonRpcErrorResponse(405, -32000, 'Method not allowed');
    res.headers.set('Allow', 'GET, POST, DELETE');
    return res;
  }

  private async readPostBody(request: Request): Promise<unknown> {
    if (!isJsonContentType(request.headers.get('content-type'))) {
      return jsonRpcErrorResponse(
        415,
        -32000,
        'Unsupported Media Type: Content-Type must be application/json',
      );
    }

    const bodyRead = await readRequestBody(request, this.maxBodyBytes);
    if (bodyRead.tooLarge) {
      return jsonRpcErrorResponse(
        413,
        -32000,
        `Payload Too Large: MCP request exceeds limit of ${this.maxBodyBytes} bytes`,
      );
    }

    const bodyText = 'text' in bodyRead ? bodyRead.text : '';
    try {
      return JSON.parse(bodyText);
    } catch {
      return jsonRpcErrorResponse(400, -32700, 'Parse error: Invalid JSON');
    }
  }

  private async handlePost(
    request: Request,
    auth: AuthContext,
    parsedBody: unknown,
    synthetic = false,
  ): Promise<Response> {
    const shelfRevisions = readShelfRevisions(request, auth);
    if (shelfRevisions === null) {
      return jsonRpcErrorResponse(400, -32602, 'Invalid X-Shelf-Revision or X-Shelf-Revisions header');
    }
    const protocolVersion = request.headers.get('mcp-protocol-version');
    const modern = hasMcpEnvelope(parsedBody) || Boolean(protocolVersion && protocolVersion >= modernMcpVersion);
    const incomingSessionId = request.headers.get('mcp-session-id')?.trim() || null;
    const isInit = isInitializeRequest(parsedBody);
    let sessionState: McpSessionState | null = null;
    let newlyCreatedSessionId: string | null = null;
    let onBindSelection: ((selection: Selection) => Promise<void>) | undefined;

    if (isInit) {
      const params = (parsedBody as { params?: Record<string, unknown> }).params ?? {};
      const supportsMcpAppsUi = detectMcpAppsUiSupport(params.capabilities);
      const presentation = supportsMcpAppsUi ? await loadOptionalTemplatePresentation() : null;
      const rawClientInfo =
        params.clientInfo && typeof params.clientInfo === 'object'
          ? (params.clientInfo as { name?: string; version?: string })
          : undefined;
      const protocolVersion =
        typeof params.protocolVersion === 'string' && params.protocolVersion
          ? params.protocolVersion
          : '2025-11-25';
      const now = Date.now();
      newlyCreatedSessionId = randomUUID();
      sessionState = {
        sessionId: newlyCreatedSessionId,
        workspaceId: auth.workspaceId,
        userId: auth.userId,
        protocolVersion,
        ...(rawClientInfo ? { clientInfo: rawClientInfo } : {}),
        supportsMcpAppsUi,
        ...(presentation ? { templatePresentationUri: presentation.uri } : {}),
        createdAt: now,
        lastSeenAt: now,
      };
    } else if (incomingSessionId) {
      const session = await this.deps.sessionStore.beginRequest(incomingSessionId, auth);
      if (!session) return jsonRpcErrorResponse(404, -32001, 'Session not found');
      sessionState = session;
      onBindSelection = selection => this.deps.sessionStore.bindSelection(session, selection);
    }

    const hostedOpenGame = this.deps.config.APP_PRODUCT === 'opengame' && auth.authMethod !== 'pilot_turn';
    const templatePresentation =
      !hostedOpenGame && sessionState?.supportsMcpAppsUi === true ? await loadOptionalTemplatePresentation() : null;

    const sessionId = sessionState?.sessionId;
    const server = createPerRequestMcpServer({
      trackRequest: sessionId ? id => this.trackRequest(sessionId, id) : undefined,
      hostedOpenGame,
      externalGameTool: this.deps.externalGameTool,
      auth,
      sessionState,
      dispatcher: this.deps.dispatcher,
      publicOrigin: this.deps.config.APP_PUBLIC_ORIGIN,
      product: this.deps.config.APP_PRODUCT,
      logger: this.deps.logger,
      templatePresentation,
      onBindSelection,
      ...(synthetic ? { synthetic: true } : {}),
      ...(shelfRevisions ? { shelfRevisions } : {}),
    });

    if (sessionId) {
      server.setNotificationHandler('notifications/cancelled', ({ params }) => {
        if (params.requestId !== undefined) void this.cancelRequests(sessionId, { requestId: params.requestId }, params.reason);
      });
    }

    if (modern) {
      const handler = createMcpHandler(() => server, { legacy: 'reject', responseMode: 'json', maxSubscriptions: 0 });
      try {
        return await handler.fetch(request, { parsedBody, authInfo: toSdkAuthInfo(auth) });
      } finally {
        await handler.close();
      }
    }
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: this.maxBodyBytes,
    });

    try {
      await server.connect(transport);
      const response = await transport.handleRequest(normalizeStreamableHttpRequest(request), {
        parsedBody,
        authInfo: toSdkAuthInfo(auth),
      });

      if (newlyCreatedSessionId && sessionState) {
        // Persist newly initialized session ONLY if initialize succeeded without JSON-RPC error.
        let initSucceeded = response.ok;
        let responseBodyText: string | null = null;
        if (initSucceeded && isJsonContentType(response.headers.get('content-type'))) {
          responseBodyText = await response.text();
          try {
            const parsedRes = JSON.parse(responseBodyText) as { error?: unknown };
            if (parsedRes.error !== undefined) initSucceeded = false;
          } catch {
            initSucceeded = false;
          }
        }
        const headers = new Headers(response.headers);
        if (initSucceeded) {
          await this.deps.sessionStore.set(sessionState, DEFAULT_MCP_SESSION_TTL_SEC);
          headers.set('Mcp-Session-Id', newlyCreatedSessionId);
        }
        return new Response(responseBodyText ?? response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }

      if (sessionState) {
        const headers = new Headers(response.headers);
        headers.set('Mcp-Session-Id', sessionState.sessionId);
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }
      return response;
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  }

  /**
   * Optional server-initiated SSE stream (`GET /mcp`) backed by `RedisEventBus`
   * channel `om:mcp:events:{workspaceId}:{sessionId}` — zero sticky sessions across pods!
   */
  private async handleGet(request: Request, auth: AuthContext): Promise<Response> {
    const sessionId = request.headers.get('mcp-session-id')?.trim();
    if (!sessionId) {
      return jsonRpcErrorResponse(400, -32600, 'Missing Mcp-Session-Id header for SSE stream');
    }
    const session = await this.loadOwnedSession(sessionId, auth);
    if (!session) {
      return jsonRpcErrorResponse(404, -32001, 'Session not found');
    }

    const channel = mcpEventsChannel(auth.workspaceId, session.sessionId);
    const encoder = new TextEncoder();
    const eventBus = this.deps.eventBus;
    const keepAliveMs = this.sseKeepAliveMs;
    let unsubscribe: (() => Promise<void>) | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (unsubscribe) {
        const fn = unsubscribe;
        unsubscribe = null;
        void fn().catch(() => {});
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const enqueue = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };

        enqueue(': connected\n\n');

        if (eventBus) {
          unsubscribe = await eventBus.subscribe(channel, (payload) => {
            enqueue(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
          });
        }

        if (keepAliveMs > 0) {
          timer = setInterval(() => {
            enqueue(': keepalive\n\n');
          }, keepAliveMs);
          if (typeof timer.unref === 'function') timer.unref();
        }

        request.signal.addEventListener(
          'abort',
          () => {
            cleanup();
            try {
              controller.close();
            } catch {
              // Stream already closed.
            }
          },
          { once: true },
        );
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Mcp-Session-Id': session.sessionId,
      },
    });
  }

  private async handleDelete(request: Request, auth: AuthContext): Promise<Response> {
    const sessionId = request.headers.get('mcp-session-id')?.trim();
    if (!sessionId) {
      return jsonRpcErrorResponse(400, -32600, 'Missing Mcp-Session-Id header');
    }
    const session = await this.loadOwnedSession(sessionId, auth);
    if (!session) {
      return jsonRpcErrorResponse(404, -32001, 'Session not found');
    }
    await this.deps.sessionStore.delete(session.sessionId);
    await this.cancelRequests(session.sessionId, { sessionDeleted: true });
    return new Response(null, { status: 204 });
  }
}

export interface McpRoutesDeps extends McpHttpTransportDeps {
  auth: AuthMiddlewareDeps;
  isSynthetic?: (c: import('hono').Context<AuthEnv>) => boolean;
}

/**
 * Creates a Hono sub-app mounting Streamable HTTP `/mcp` guarded strictly by Bearer-ONLY auth
 * (PAT, OAuth 2.1 access token, or OIDC JWT — NEVER browser session cookies!).
 */
export function createMcpHttpRoutes(deps: McpRoutesDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const bearerOnly = createMcpBearerAuthMiddleware(deps.auth);
  const handler = new McpStreamableHttpHandler(deps);

  app.all('/mcp', async (c, next) => {
    const rejection = await bearerOnly(c, next);
    if (rejection) return applyMcpResponsePolicy(c.req.raw, rejection);
  }, async (c) => {
    const auth = getAuthContext(c);
    return handler.handle(c.req.raw, auth, { synthetic: deps.isSynthetic?.(c) === true || Boolean(c.get('isSynthetic')) });
  });

  return app;
}
