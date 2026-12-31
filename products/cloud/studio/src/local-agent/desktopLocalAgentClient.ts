import { useSyncExternalStore } from 'react';
import { dispatchPrivateAccountChanged } from '../motion/swrCache';

export type LocalAgentExecutionMode = 'cloud' | 'local';
export type LocalAgentProviderId = 'claude' | 'codex' | 'pi-byok';
export type ByokTextProtocol =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'azure'
  | 'ollama'
  | 'senseaudio'
  | 'aihubmix';
export type ByokMediaModality = 'image' | 'video' | 'audio';
export type MediaRoutingMode = 'byok-first' | 'cloud-only';

export type ByokMediaProviderId =
  | 'openai'
  | 'volcengine'
  | 'grok'
  | 'nanobanana'
  | 'imagerouter'
  | 'openrouter'
  | 'custom-image'
  | 'fal'
  | 'leonardo'
  | 'minimax'
  | 'elevenlabs'
  | 'fishaudio'
  | 'senseaudio'
  | 'aihubmix';

export interface LocalAgentModelOption {
  readonly id: string;
  readonly label: string;
  readonly reasoning?: readonly string[];
}

export interface LocalAgentCliStatus {
  readonly id: LocalAgentProviderId;
  readonly label: string;
  readonly kind: 'byoa-cli' | 'byok-builtin';
  readonly installed: boolean;
  readonly version?: string;
  readonly authStatus: 'ready' | 'login-required' | 'needs-key' | 'not-installed' | 'unknown';
  readonly detail?: string;
  readonly models: readonly LocalAgentModelOption[];
}

export interface ByokTextProviderSummary {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly apiVersion?: string;
  readonly requiresApiKey: boolean;
  readonly hasApiKey: boolean;
  readonly keyMask?: string;
  readonly source: 'keychain' | 'env' | 'none';
  readonly isDefault: boolean;
  readonly updatedAtMs: number;
}

export interface ByokMediaProviderSummary {
  readonly providerId: ByokMediaProviderId;
  readonly label: string;
  readonly baseUrl: string;
  readonly defaultModel?: string;
  readonly modalities: readonly ByokMediaModality[];
  readonly hasApiKey: boolean;
  readonly keyMask?: string;
  readonly source: 'keychain' | 'env' | 'none';
  readonly updatedAtMs: number;
}

export interface CloudMcpAuthStatus {
  readonly connected: boolean;
  readonly endpoint: string;
  readonly accountId: string | null;
  readonly workspaceId: string | null;
  readonly expiresAtMs: number | null;
  readonly scope: string | null;
  readonly toolCount: number | null;
  readonly lastError: string | null;
}

export type LocalAgentToolCategory =
  | 'command'
  | 'file_read'
  | 'file_write'
  | 'file_edit'
  | 'file_delete'
  | 'search'
  | 'web'
  | 'mcp'
  | 'agent'
  | 'tool';

export interface LocalAgentSession {
  readonly sessionId: string;
  readonly accountKey: string;
  readonly title: string;
  readonly providerId: LocalAgentProviderId;
  readonly model: string;
  readonly textProviderConfigId?: string;
  readonly providerThreadId?: string;
  readonly state?: 'idle' | 'running' | 'failed' | 'cancelled';
  readonly messageCount?: number;
  readonly lastTurnId?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface LocalAgentToolCall {
  readonly callId: string;
  readonly name: string;
  readonly category?: LocalAgentToolCategory;
  readonly command?: string;
  readonly exitCode?: number;
  readonly argsSummary?: string;
  readonly status: 'running' | 'completed' | 'failed';
  readonly resultSummary?: string;
  readonly route?: 'byok-media' | 'cloud-mcp' | 'local';
  readonly providerId?: string;
  readonly studioUrl?: string;
  readonly startedAtMs?: number;
  readonly finishedAtMs?: number;
}

export interface LocalAgentArtifact {
  readonly id: string;
  readonly kind: 'studio' | 'image' | 'video' | 'audio' | 'file';
  readonly title: string;
  readonly studio?: 'design' | 'game' | 'tv' | 'motion';
  readonly projectId?: string;
  readonly studioUrl?: string;
  readonly localPath?: string;
  readonly mimeType?: string;
  readonly previewUrl?: string;
  readonly route?: 'byok-media' | 'cloud-mcp';
  readonly providerId?: string;
}

export interface LocalAgentContextTag {
  readonly kind: 'mode' | 'param' | 'skill';
  readonly label: string;
}

export interface LocalAgentMessage {
  readonly messageId: string;
  readonly sessionId: string;
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string;
  readonly displayText?: string;
  readonly contextTags?: readonly LocalAgentContextTag[];
  readonly reasoning?: string;
  readonly toolCalls?: readonly LocalAgentToolCall[];
  readonly artifacts?: readonly LocalAgentArtifact[];
  readonly status: 'streaming' | 'completed' | 'failed' | 'aborted';
  readonly errorMessage?: string;
  readonly createdAtMs: number;
}

export interface LocalAgentActiveTurnSummary {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly phase: 'running' | 'awaiting_approval' | 'aborting';
}

export interface LocalAgentSessionDetail {
  readonly session: LocalAgentSession;
  readonly messages: readonly LocalAgentMessage[];
}

export interface LegacyDetectedMediaEntry {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly hasKey: boolean;
  readonly keyMask?: string;
  readonly source: 'media-config.json' | 'env';
}

export interface LegacyDetectedTextHint {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly keyMask: string;
  readonly source: 'media-config-seed' | 'env' | 'app-config-cli-env';
}

export interface LegacyConfigScanSummary {
  readonly foundLegacyDir: boolean;
  readonly legacyDirLabel: string | null;
  readonly mediaEntries: readonly LegacyDetectedMediaEntry[];
  readonly textHints: readonly LegacyDetectedTextHint[];
  readonly preferredLegacyAgentId: string | null;
  readonly localStorageNote: string;
  readonly dismissed: boolean;
}

export interface LocalAgentBootstrapSnapshot {
  readonly mode: LocalAgentExecutionMode;
  readonly accountId: string | null;
  readonly providers: readonly LocalAgentCliStatus[];
  readonly textProviders: readonly ByokTextProviderSummary[];
  readonly mediaProviders: readonly ByokMediaProviderSummary[];
  readonly mediaRoutingMode: MediaRoutingMode;
  readonly defaultMediaProviders: {
    readonly image: ByokMediaProviderId | null;
    readonly video: ByokMediaProviderId | null;
    readonly audio: ByokMediaProviderId | null;
  };
  readonly cloudMcp: CloudMcpAuthStatus;
  readonly sessions: readonly LocalAgentSession[];
  readonly activeTurn?: LocalAgentActiveTurnSummary | null;
  readonly legacyScan: LegacyConfigScanSummary;
}

export type NormalizedAgentEvent =
  | { readonly type: 'turn.started'; readonly sessionId: string; readonly turnId: string; readonly messageId: string; readonly providerId: LocalAgentProviderId; readonly providerThreadId?: string }
  | { readonly type: 'text.delta'; readonly sessionId: string; readonly turnId: string; readonly messageId: string; readonly delta: string }
  | { readonly type: 'reasoning.delta'; readonly sessionId: string; readonly turnId: string; readonly messageId: string; readonly delta: string }
  | { readonly type: 'tool.started'; readonly sessionId: string; readonly turnId: string; readonly messageId: string; readonly callId: string; readonly name: string; readonly category?: LocalAgentToolCategory; readonly command?: string; readonly argsSummary?: string; readonly route?: 'byok-media' | 'cloud-mcp' | 'local'; readonly providerId?: string; readonly startedAtMs?: number }
  | { readonly type: 'tool.completed'; readonly sessionId: string; readonly turnId: string; readonly messageId: string; readonly callId: string; readonly ok: boolean; readonly name?: string; readonly category?: LocalAgentToolCategory; readonly command?: string; readonly exitCode?: number; readonly summary?: string; readonly route?: 'byok-media' | 'cloud-mcp' | 'local'; readonly providerId?: string; readonly studioUrl?: string; readonly artifact?: LocalAgentArtifact; readonly finishedAtMs?: number }
  | { readonly type: 'preview.ready'; readonly sessionId: string; readonly turnId: string; readonly studio: 'design' | 'game' | 'tv' | 'motion'; readonly projectId: string; readonly studioUrl: string; readonly title?: string }
  | { readonly type: 'approval.requested'; readonly sessionId: string; readonly turnId: string; readonly approvalId: string; readonly kind: 'spend' | 'publish'; readonly url?: string; readonly detail: string }
  | { readonly type: 'turn.completed'; readonly sessionId: string; readonly turnId: string; readonly messageId: string }
  | { readonly type: 'turn.failed'; readonly sessionId: string; readonly turnId: string; readonly messageId: string; readonly code: string; readonly message: string };

export interface ByokTextProviderSaveInput {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly apiVersion?: string;
  readonly apiKey?: string;
  readonly preserveExistingKey?: boolean;
  readonly requiresApiKey?: boolean;
  readonly setAsDefault?: boolean;
}

export interface ByokMediaProviderSaveInput {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl?: string;
  readonly defaultModel?: string;
  readonly apiKey?: string;
  readonly preserveExistingKey?: boolean;
}

export interface ByokConnectionTestResult {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly statusCode: number | null;
  readonly message: string;
  readonly discoveredModels?: readonly string[];
}

export interface DesktopLocalAgentHandshakeDetail {
  readonly port: number;
  readonly nonce: string;
  readonly protocolVersion?: string;
}

export interface DesktopLocalAgentState {
  readonly available: boolean;
  readonly connecting: boolean;
  readonly error: string | null;
  readonly snapshot: LocalAgentBootstrapSnapshot | null;
  readonly epoch?: number;
  /** Monotonically incremented only on fresh `localAgent.bootstrap` refreshes (never on partial snapshot patches). */
  readonly bootstrapVersion?: number;
}

declare global {
  interface Window {
    __OD_LOCAL_AGENT_HANDSHAKE__?: DesktopLocalAgentHandshakeDetail;
  }
}

interface DaemonConnection {
  readonly port: number;
  readonly baseUrl: string;
  readonly sessionToken: string;
}

const MAX_SSE_RECONNECT_ATTEMPTS = 3;
const SSE_RECONNECT_BACKOFF_MS = [500, 1000, 2000] as const;

// Keep daemon credentials exclusively in module closure (never in localStorage, sessionStorage, cookies, or URLs).
let activeConnection: DaemonConnection | null = null;
let connectionEpoch = 0;
let bootstrapVersion = 0;
let eventStreamAbort: AbortController | null = null;
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let sseReconnectAttempts = 0;
let state: DesktopLocalAgentState = {
  available: false,
  connecting: false,
  error: null,
  snapshot: null,
  epoch: 0,
  bootstrapVersion: 0,
};

const stateListeners = new Set<() => void>();
const eventListeners = new Set<(event: NormalizedAgentEvent) => void>();
const epochListeners = new Set<(epoch: number) => void>();
const reconnectListeners = new Set<() => void>();
let bootstrapped = false;
let handshakePromise: Promise<boolean> | null = null;
let queuedHandshakeDetail: DesktopLocalAgentHandshakeDetail | null = null;

function notifyState(): void {
  for (const listener of stateListeners) {
    try {
      listener();
    } catch {
      // fail-open: isolate subscriber callback errors so other listeners continue receiving updates
    }
  }
}

function notifyEpoch(nextEpoch: number): void {
  for (const listener of epochListeners) {
    try {
      listener(nextEpoch);
    } catch {
      // fail-open: isolate epoch listener errors
    }
  }
}

function notifyReconnect(): void {
  for (const listener of reconnectListeners) {
    try {
      listener();
    } catch {
      // fail-open: isolate reconnect listener errors
    }
  }
}

function setState(patch: Partial<DesktopLocalAgentState>): void {
  state = { ...state, ...patch, epoch: connectionEpoch, bootstrapVersion };
  notifyState();
}

function clearSseReconnectTimer(): void {
  if (sseReconnectTimer !== null) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
}

function stopEventStream(): void {
  clearSseReconnectTimer();
  sseReconnectAttempts = 0;
  if (eventStreamAbort) {
    eventStreamAbort.abort();
    eventStreamAbort = null;
  }
}

function revokeConnection(reason?: string): void {
  stopEventStream();
  activeConnection = null;
  connectionEpoch += 1;
  notifyEpoch(connectionEpoch);
  setState({
    available: false,
    connecting: false,
    snapshot: null,
    error: reason ?? null,
  });
}

function dispatchEventBlock(block: string): void {
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return;
  let parsed: NormalizedAgentEvent;
  try {
    parsed = JSON.parse(dataLines.join('\n')) as NormalizedAgentEvent;
  } catch {
    // fail-open: ignore malformed SSE keepalive/partial event frames
    return;
  }
  for (const listener of eventListeners) {
    try {
      listener(parsed);
    } catch {
      // fail-open: isolate event subscriber callback errors
    }
  }
}

function scheduleEventStreamReconnect(conn: DaemonConnection, expectedEpoch: number): void {
  if (
    sseReconnectTimer !== null
    || activeConnection !== conn
    || connectionEpoch !== expectedEpoch
    || eventListeners.size === 0
  ) {
    return;
  }
  if (sseReconnectAttempts >= MAX_SSE_RECONNECT_ATTEMPTS) {
    return;
  }
  const delayMs = SSE_RECONNECT_BACKOFF_MS[Math.min(sseReconnectAttempts, SSE_RECONNECT_BACKOFF_MS.length - 1)] ?? 2000;
  sseReconnectAttempts += 1;
  sseReconnectTimer = setTimeout(() => {
    sseReconnectTimer = null;
    if (activeConnection !== conn || connectionEpoch !== expectedEpoch || eventListeners.size === 0) return;
    ensureEventStream(true);
  }, delayMs);
}

function ensureEventStream(isReconnect = false): void {
  if (!activeConnection || eventStreamAbort || eventListeners.size === 0) return;
  clearSseReconnectTimer();
  const conn = activeConnection;
  const streamEpoch = connectionEpoch;
  const controller = new AbortController();
  eventStreamAbort = controller;

  void (async () => {
    let shouldReconnect = false;
    try {
      const response = await fetch(`${conn.baseUrl}/v1/events`, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          'X-OD-Local-Agent-Token': conn.sessionToken,
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted || activeConnection !== conn || connectionEpoch !== streamEpoch) {
        return;
      }
      if (response.status === 401 || response.status === 403) {
        // Fail fast on revoked/unauthorized session token; wait for a fresh desktop handshake.
        revokeConnection('Desktop Local Agent session expired.');
        return;
      }
      if (!response.ok || !response.body) {
        shouldReconnect = true;
        return;
      }
      sseReconnectAttempts = 0;
      if (isReconnect) {
        notifyReconnect();
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!controller.signal.aborted && activeConnection === conn && connectionEpoch === streamEpoch) {
        const { value, done } = await reader.read();
        if (done) {
          shouldReconnect = true;
          break;
        }
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let sep = buffer.indexOf('\n\n');
        while (sep !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          dispatchEventBlock(block);
          sep = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim() && !controller.signal.aborted && activeConnection === conn && connectionEpoch === streamEpoch) {
        dispatchEventBlock(buffer);
      }
    } catch {
      // fail-open: SSE stream ended or was aborted; retry boundedly if still active
      if (!controller.signal.aborted && activeConnection === conn && connectionEpoch === streamEpoch) {
        shouldReconnect = true;
      }
    } finally {
      if (eventStreamAbort === controller) {
        eventStreamAbort = null;
      }
      if (shouldReconnect && !controller.signal.aborted && activeConnection === conn && connectionEpoch === streamEpoch) {
        scheduleEventStreamReconnect(conn, streamEpoch);
      }
    }
  })();
}

async function rpc<T>(capability: string, input: unknown = {}): Promise<T> {
  const conn = activeConnection;
  if (!conn) {
    throw new Error('Desktop Local Agent daemon is not connected.');
  }
  const reqEpoch = connectionEpoch;
  const response = await fetch(`${conn.baseUrl}/v1/rpc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-OD-Local-Agent-Token': conn.sessionToken,
    },
    body: JSON.stringify({ capability, input }),
  });
  if (response.status === 401 || response.status === 403) {
    if (activeConnection === conn && connectionEpoch === reqEpoch) {
      revokeConnection('Desktop Local Agent session expired.');
    }
    throw new Error(`Local Agent session unauthorized (${response.status})`);
  }
  const payload = (await response.json().catch(() => {
    // fail-open: daemon may return an empty or non-JSON body on transport/status failures
    return null;
  })) as {
    ok?: boolean;
    data?: T;
    error?: { code?: string; message?: string };
  } | null;
  if (reqEpoch !== connectionEpoch || activeConnection !== conn) {
    throw new DOMException('Desktop Local Agent connection changed.', 'AbortError');
  }
  if (!response.ok || !payload) {
    throw new Error(payload?.error?.message || `Local Agent RPC failed (${response.status})`);
  }
  if (payload.ok !== true) {
    throw new Error(payload.error?.message || payload.error?.code || 'Local Agent RPC error');
  }
  return payload.data as T;
}

export async function connectDesktopLocalAgentHandshake(
  detail: DesktopLocalAgentHandshakeDetail,
): Promise<boolean> {
  const port = Number(detail.port);
  const nonce = typeof detail.nonce === 'string' ? detail.nonce.trim() : '';
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !nonce) {
    return false;
  }
  if (handshakePromise) {
    queuedHandshakeDetail = { port, nonce, protocolVersion: detail.protocolVersion };
    return handshakePromise;
  }
  setState({ connecting: true, error: null });
  const baseUrl = `http://127.0.0.1:${port}`;

  let task: Promise<boolean> | null = null;
  task = (async (): Promise<boolean> => {
    try {
      const response = await fetch(`${baseUrl}/v1/handshake`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ nonce }),
      });
      const payload = (await response.json().catch(() => {
        // fail-open: handshake rejection may omit a JSON error envelope
        return null;
      })) as {
        ok?: boolean;
        sessionToken?: string;
        error?: { message?: string };
      } | null;
      if (!response.ok || !payload?.ok || !payload.sessionToken) {
        setState({
          connecting: false,
          error: payload?.error?.message || `Handshake rejected (${response.status})`,
        });
        return false;
      }
      stopEventStream();
      connectionEpoch += 1;
      const nextEpoch = connectionEpoch;
      activeConnection = {
        port,
        baseUrl,
        sessionToken: payload.sessionToken,
      };
      notifyEpoch(nextEpoch);
      const snapshot = await rpc<LocalAgentBootstrapSnapshot>('localAgent.bootstrap', {});
      if (connectionEpoch !== nextEpoch) {
        return false;
      }
      bootstrapVersion += 1;
      setState({
        available: true,
        connecting: false,
        error: null,
        snapshot,
      });
      ensureEventStream(false);
      return true;
    } catch (error) {
      setState({
        connecting: false,
        error: error instanceof Error ? error.message : 'Could not connect to desktop Local Agent daemon',
      });
      return false;
    } finally {
      if (handshakePromise === task) {
        handshakePromise = null;
      }
      if (queuedHandshakeDetail) {
        const nextDetail = queuedHandshakeDetail;
        queuedHandshakeDetail = null;
        void connectDesktopLocalAgentHandshake(nextDetail);
      }
    }
  })();

  handshakePromise = task;
  return task;
}

export function disconnectDesktopLocalAgent(reason?: string): void {
  revokeConnection(reason);
}

function consumeDevPairingHash(): DesktopLocalAgentHandshakeDetail | null {
  if (typeof window === 'undefined' || !window.location.hash) return null;
  // Security boundary: NEVER allow URL hash pairing on production hosts (prevents phishing/local-port hijacking).
  const isLoopbackHost =
    window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
  if (!import.meta.env.DEV || !isLoopbackHost) return null;
  const raw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  if (!params.has('local_agent_port') && !params.has('local_agent_nonce')) return null;

  const rawPort = params.get('local_agent_port')?.trim() ?? '';
  const rawNonce = params.get('local_agent_nonce')?.trim() ?? '';
  params.delete('local_agent_port');
  params.delete('local_agent_nonce');
  const rest = params.toString();
  const nextUrl = `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ''}`;
  try {
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // fail-open: restricted embedded/test history APIs may forbid replaceState
  }

  if (!/^\d+$/.test(rawPort) || !rawNonce) return null;
  return { port: Number.parseInt(rawPort, 10), nonce: rawNonce };
}

export function bootstrapDesktopLocalAgentDaemon(): void {
  if (typeof window === 'undefined' || bootstrapped) return;
  bootstrapped = true;

  const onHandshakeEvent = (event: Event) => {
    const custom = event as CustomEvent<DesktopLocalAgentHandshakeDetail>;
    const detail = custom.detail;
    try {
      delete window.__OD_LOCAL_AGENT_HANDSHAKE__;
    } catch {
      window.__OD_LOCAL_AGENT_HANDSHAKE__ = undefined;
    }
    if (detail) {
      void connectDesktopLocalAgentHandshake(detail);
    }
  };
  window.addEventListener('od:local-agent-handshake', onHandshakeEvent);

  const initial = window.__OD_LOCAL_AGENT_HANDSHAKE__;
  if (initial) {
    try {
      delete window.__OD_LOCAL_AGENT_HANDSHAKE__;
    } catch {
      window.__OD_LOCAL_AGENT_HANDSHAKE__ = undefined;
    }
    void connectDesktopLocalAgentHandshake(initial);
    return;
  }

  const fromHash = consumeDevPairingHash();
  if (fromHash) {
    void connectDesktopLocalAgentHandshake(fromHash);
  }
}

export function getDesktopLocalAgentState(): DesktopLocalAgentState {
  return state;
}

export function getDesktopLocalAgentEpoch(): number {
  return connectionEpoch;
}

export function isDesktopLocalAgentAvailable(): boolean {
  return state.available;
}

export function subscribeDesktopLocalAgentState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function subscribeDesktopLocalAgentEpoch(listener: (epoch: number) => void): () => void {
  epochListeners.add(listener);
  return () => {
    epochListeners.delete(listener);
  };
}

export function subscribeDesktopLocalAgentReconnect(listener: () => void): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

export function subscribeDesktopLocalAgentEvents(
  listener: (event: NormalizedAgentEvent) => void,
): () => void {
  eventListeners.add(listener);
  ensureEventStream(false);
  return () => {
    eventListeners.delete(listener);
    if (eventListeners.size === 0) {
      stopEventStream();
    }
  };
}

export function useDesktopLocalAgent(): DesktopLocalAgentState {
  return useSyncExternalStore(
    subscribeDesktopLocalAgentState,
    getDesktopLocalAgentState,
    getDesktopLocalAgentState,
  );
}

export async function refreshDesktopLocalAgentSnapshot(): Promise<LocalAgentBootstrapSnapshot | null> {
  if (!activeConnection) return null;
  const snapshot = await rpc<LocalAgentBootstrapSnapshot>('localAgent.bootstrap', {});
  bootstrapVersion += 1;
  setState({ available: true, snapshot, error: null });
  return snapshot;
}

export async function refreshDesktopLocalProviders(): Promise<readonly LocalAgentCliStatus[]> {
  const providers = await rpc<readonly LocalAgentCliStatus[]>('localAgent.providers.refresh', {});
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, providers } });
  }
  return providers;
}

export async function connectDesktopCloudMcp(options?: {
  readonly forceSystemBrowser?: boolean;
}): Promise<CloudMcpAuthStatus> {
  const cloudMcp = await rpc<CloudMcpAuthStatus>(
    'localAgent.cloudMcp.connect',
    options?.forceSystemBrowser ? { forceSystemBrowser: true } : {},
  );
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, cloudMcp } });
  }
  // In-client OAuth shares Electron's session cookie jar; when the user signs in during MCP consent,
  // notify Studio so the main window immediately exits guest mode and unlocks private Studio previews.
  if (cloudMcp.connected && typeof window !== 'undefined') {
    dispatchPrivateAccountChanged(false);
  }
  return cloudMcp;
}

export async function disconnectDesktopCloudMcp(): Promise<CloudMcpAuthStatus> {
  const cloudMcp = await rpc<CloudMcpAuthStatus>('localAgent.cloudMcp.disconnect', {});
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, cloudMcp } });
  }
  return cloudMcp;
}

export async function saveDesktopByokTextProvider(
  input: ByokTextProviderSaveInput,
): Promise<readonly ByokTextProviderSummary[]> {
  const textProviders = await rpc<readonly ByokTextProviderSummary[]>('localAgent.byok.saveText', input);
  await refreshDesktopLocalAgentSnapshot();
  return textProviders;
}

export async function deleteDesktopByokTextProvider(id: string): Promise<readonly ByokTextProviderSummary[]> {
  const textProviders = await rpc<readonly ByokTextProviderSummary[]>('localAgent.byok.deleteText', { id });
  await refreshDesktopLocalAgentSnapshot();
  return textProviders;
}

export async function testDesktopByokTextProvider(input: {
  readonly id?: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly model?: string;
  readonly apiKey?: string;
}): Promise<ByokConnectionTestResult> {
  return rpc<ByokConnectionTestResult>('localAgent.byok.testText', input);
}

export async function saveDesktopByokMediaProvider(
  input: ByokMediaProviderSaveInput,
): Promise<readonly ByokMediaProviderSummary[]> {
  const mediaProviders = await rpc<readonly ByokMediaProviderSummary[]>('localAgent.byok.saveMedia', input);
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, mediaProviders } });
  }
  return mediaProviders;
}

export async function deleteDesktopByokMediaProvider(
  providerId: ByokMediaProviderId,
): Promise<readonly ByokMediaProviderSummary[]> {
  const mediaProviders = await rpc<readonly ByokMediaProviderSummary[]>('localAgent.byok.deleteMedia', {
    providerId,
  });
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, mediaProviders } });
  }
  return mediaProviders;
}

export async function testDesktopByokMediaProvider(input: {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl?: string;
  readonly apiKey?: string;
}): Promise<ByokConnectionTestResult> {
  return rpc<ByokConnectionTestResult>('localAgent.byok.testMedia', input);
}

export async function updateDesktopMediaRouting(input: {
  readonly mediaRoutingMode?: MediaRoutingMode;
  readonly defaultMediaProviders?: {
    readonly image?: ByokMediaProviderId | null;
    readonly video?: ByokMediaProviderId | null;
    readonly audio?: ByokMediaProviderId | null;
  };
}): Promise<{
  readonly mediaRoutingMode: MediaRoutingMode;
  readonly defaultMediaProviders: LocalAgentBootstrapSnapshot['defaultMediaProviders'];
}> {
  const updated = await rpc<{
    readonly mediaRoutingMode: MediaRoutingMode;
    readonly defaultMediaProviders: LocalAgentBootstrapSnapshot['defaultMediaProviders'];
  }>('localAgent.byok.updateMediaRouting', input);
  if (state.snapshot) {
    setState({
      snapshot: {
        ...state.snapshot,
        mediaRoutingMode: updated.mediaRoutingMode,
        defaultMediaProviders: updated.defaultMediaProviders,
      },
    });
  }
  return updated;
}

export async function importDesktopLegacyScan(): Promise<{
  readonly importedTextCount: number;
  readonly importedMediaCount: number;
  readonly summary: LegacyConfigScanSummary;
}> {
  const result = await rpc<{
    readonly importedTextCount: number;
    readonly importedMediaCount: number;
    readonly summary: LegacyConfigScanSummary;
  }>('localAgent.legacy.importScan', { includeMedia: true, includeText: true });
  await refreshDesktopLocalAgentSnapshot();
  return result;
}

export async function importDesktopLegacyPaste(payload: string): Promise<{
  readonly importedTextCount: number;
  readonly importedMediaCount: number;
  readonly summary: LegacyConfigScanSummary;
}> {
  const result = await rpc<{
    readonly importedTextCount: number;
    readonly importedMediaCount: number;
    readonly summary: LegacyConfigScanSummary;
  }>('localAgent.legacy.importPaste', { payload });
  await refreshDesktopLocalAgentSnapshot();
  return result;
}

export async function dismissDesktopLegacyScan(): Promise<LegacyConfigScanSummary> {
  const legacyScan = await rpc<LegacyConfigScanSummary>('localAgent.legacy.dismiss', {});
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, legacyScan } });
  }
  return legacyScan;
}

export async function listDesktopLocalSessions(): Promise<readonly LocalAgentSession[]> {
  const sessions = await rpc<readonly LocalAgentSession[]>('localAgent.sessions.list', {});
  if (state.snapshot) {
    setState({ snapshot: { ...state.snapshot, sessions } });
  }
  return sessions;
}

export async function createDesktopLocalSession(input?: {
  readonly title?: string;
  readonly providerId?: LocalAgentProviderId;
  readonly model?: string;
  readonly textProviderConfigId?: string;
}): Promise<LocalAgentSession> {
  const session = await rpc<LocalAgentSession>('localAgent.sessions.create', input ?? {});
  await listDesktopLocalSessions();
  return session;
}

export async function getDesktopLocalSession(sessionId: string): Promise<LocalAgentSessionDetail | null> {
  return rpc<LocalAgentSessionDetail | null>('localAgent.sessions.get', { sessionId });
}

export async function renameDesktopLocalSession(
  sessionId: string,
  title: string,
): Promise<LocalAgentSession | null> {
  const renamed = await rpc<LocalAgentSession | null>('localAgent.sessions.rename', { sessionId, title });
  await listDesktopLocalSessions();
  return renamed;
}

export async function deleteDesktopLocalSession(sessionId: string): Promise<void> {
  await rpc<{ readonly ok: boolean }>('localAgent.sessions.delete', { sessionId });
  await listDesktopLocalSessions();
}

export async function sendDesktopLocalTurn(input: {
  readonly sessionId: string;
  readonly content: string;
  readonly displayText?: string;
  readonly contextTags?: readonly LocalAgentContextTag[];
  readonly providerId?: LocalAgentProviderId;
  readonly model?: string;
  readonly reasoning?: string;
  readonly textProviderConfigId?: string;
  readonly skipCloudMcp?: boolean;
}): Promise<{ readonly turnId: string; readonly userMessageId: string; readonly assistantMessageId: string }> {
  return rpc('localAgent.turn.send', input);
}

export async function abortDesktopLocalTurn(target?: {
  readonly sessionId?: string;
  readonly turnId?: string;
}): Promise<{ readonly aborted: boolean }> {
  return rpc<{ readonly aborted: boolean }>('localAgent.turn.abort', {
    ...(target?.sessionId ? { sessionId: target.sessionId } : {}),
    ...(target?.turnId ? { turnId: target.turnId } : {}),
  });
}

export async function fetchDesktopLocalMediaBlobUrl(
  relativePath: string,
  expectedEpoch?: number,
): Promise<string | null> {
  const conn = activeConnection;
  if (!conn) return null;
  const reqEpoch = expectedEpoch ?? connectionEpoch;
  if (reqEpoch !== connectionEpoch) return null;
  const clean = relativePath.replace(/^\/+/, '');
  const response = await fetch(`${conn.baseUrl}/v1/media/${encodeURI(clean)}`, {
    method: 'GET',
    headers: { 'X-OD-Local-Agent-Token': conn.sessionToken },
  });
  if (response.status === 401) {
    if (activeConnection === conn && connectionEpoch === reqEpoch) {
      revokeConnection('Desktop Local Agent session expired.');
    }
    return null;
  }
  if (!response.ok) return null;
  const blob = await response.blob();
  if (reqEpoch !== connectionEpoch || activeConnection !== conn) {
    return null;
  }
  return URL.createObjectURL(blob);
}

export function resetDesktopLocalAgentForTest(): void {
  stopEventStream();
  activeConnection = null;
  connectionEpoch += 1;
  bootstrapVersion = 0;
  handshakePromise = null;
  queuedHandshakeDetail = null;
  bootstrapped = false;
  state = {
    available: false,
    connecting: false,
    error: null,
    snapshot: null,
    epoch: connectionEpoch,
    bootstrapVersion,
  };
  notifyEpoch(connectionEpoch);
  notifyState();
}

export function setDesktopLocalAgentStateForTest(next: DesktopLocalAgentState): void {
  if (typeof next.epoch === 'number') {
    connectionEpoch = next.epoch;
  }
  if (typeof next.bootstrapVersion === 'number') {
    bootstrapVersion = next.bootstrapVersion;
  } else if (next.snapshot) {
    bootstrapVersion += 1;
  }
  state = { ...next, epoch: connectionEpoch, bootstrapVersion };
  notifyEpoch(connectionEpoch);
  notifyState();
}
