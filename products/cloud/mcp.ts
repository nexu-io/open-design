import { publishApprovalMcpResult, publishApprovalRetry } from './shared/mcp-publish-approval.ts';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { readFile } from 'node:fs/promises';
import { normalizeInlineResult } from './shared/inline-video-result.js';
import { inlineVideoUri, legacyInlineVideoUri } from './shared/inline-video.ts';
import { publicToolName, legacyToolName, publicToolResult } from './shared/public-names.mjs';
import { assetReadToolResult } from './shared/asset-library.ts';
import {
  buildVisualVerifyToolResult,
  extractDegradedVisualErrorFields,
  isVisualVerifyTool,
} from './shared/visual-verification.ts';
import { createInterface } from 'node:readline';
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from './workspace.ts';
import { ensureService, VERSION } from './preview.ts';
import { tools, callTool } from './mcp-tools.ts';
export { tools, callTool } from './mcp-tools.ts';
import { resolveSpatialTaskTimeoutMs } from './gateway/opendesign-3d.ts';
import { createToolRegistry, releaseProfile } from './shared/mcp-registry.ts';
import { phase1Tools, finalVideoTool, validateInput, normalizeToolInput, phase1TransportTool } from './shared/phase1-tools.ts';
import { workflowResources, readWorkflowResource, workflowEntryGuide } from './shared/workflow.ts';
import { ensureEditor, editorRequest, editorHeaders, sharedEditorEnabled } from './editor-runtime.ts';
import { isMain } from './shared/entry.ts';
import type { Selection } from './editor-runtime.ts';
import { createAppTracking, closeTracking, isProviderSetupOpenTool, providerSetupOpenedFields, type OmTracking } from './shared/tracking.ts';
import { extractCodexThreadMeta, flushCodexSessionTracking, isCompletedExportToolResult, recordCodexThreadActivity, syncActiveCodexThreads } from './shared/codex-session-tracking.ts';
import { extractHostSessionMeta, flushHostSessionTracking, recordHostSessionActivity, syncActiveHostSessions } from './shared/host-session-tracking.ts';
import { uuid } from './tracking/core.ts';
import { mcpRawToolNames, mcpToolNames } from './tracking/events.ts';
import { gameToolFields, normalizeMcpCallerSurface, resolveCanonicalMcpToolName, resolveKernelToolStudioId, toolFailureFields, toolFinishedFields, toolInputFields, type McpCallerSurface } from './tracking/tool-fields.ts';
import { identifyHost, unknownHost } from './tracking/host.ts';
import type { HostContext } from './tracking/host.ts';
import { templateCatalogFor } from './prism-templates.ts';
import { templateConfig } from './shared/template-config.ts';
import { createMcpClientState, negotiateTemplatePresentation, showTemplateRecommendations, templatePresentationName, templatePresentationUriPrefix } from './shared/mcp-template-recommendations.ts';
import type { McpClientState } from './shared/mcp-template-recommendations.ts';
import { gameToolAnnotations } from './shared/game-tools.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  OPENDESIGN_TEMPLATE_APP_NAME,
  getKernelTool,
  isAutomationEnabled,
  isKernelLegacyExplicit,
  isKernelToolName,
  kernelInstructions,
  kernelToolAnnotations,
  normalizeGameKernelArgs,
  opendesignAutomationTool,
  opendesignShowVideoTool,
  resolveDefaultV2KernelMode,
  resolveKernelEnvelope,
} from './shared/opendesign-kernel-tools.ts';
import { applyProtocolEnvelope, normalizePlayableUrls } from './shared/protocol-envelope.ts';
import { hasMcpEnvelope, loadModernMcpSdk, type ModernMcpSdk } from './shared/mcp-modern.ts';
import { resolvePublicOrigin } from './gateway/agent-runtimes.ts';
import {
  compactRuntimeUpdateNotice,
  readPendingBackgroundUpdateNotice,
  scheduleBackgroundSourceUpdate,
  shouldAutoUpdateForToolCall,
  type RuntimeUpdateNotice,
  type SourceUpdateApplyResult,
  type SourceUpdateCheckResult,
} from './shared/source-update.ts';

const MIN_PHASE1_BRIDGE_TIMEOUT_MS = 900_000;
const PHASE1_BRIDGE_HEADROOM_MS = 120_000;

/**
 * Resolve the stdio MCP -> local backend HTTP bridge timeout.
 * Always exceeds the backend's 3D/World spatial pipeline timeout so structured server errors
 * reach the MCP caller instead of being preempted by a premature local client timeout.
 */
export function resolvePhase1BridgeTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const spatialTimeoutMs = Math.max(
    resolveSpatialTaskTimeoutMs(env, undefined, '3d'),
    resolveSpatialTaskTimeoutMs(env, undefined, 'world'),
  );
  return Math.max(MIN_PHASE1_BRIDGE_TIMEOUT_MS, spatialTimeoutMs + PHASE1_BRIDGE_HEADROOM_MS);
}

function extractStableRequestId(args: unknown): string | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const raw = (args as { requestId?: unknown }).requestId;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/**
 * Post a JSON payload to the local backend `/motion-api/phase1/call` bridge via Node's native
 * `http`/`https` client instead of global `fetch`, avoiding undici's implicit 300s `headersTimeout`
 * that otherwise drops long-running sync tools (e.g. 3D/World generation or exports) with a bare
 * `"fetch failed"` error before the backend replies.
 */
export async function postLocalPhase1Call(
  origin: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  options: { timeoutMs?: number; requestId?: string } = {},
): Promise<{ ok: boolean; status: number; body: any }> {
  const target = new URL('/motion-api/phase1/call', origin);
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? Math.floor(options.timeoutMs)
    : resolvePhase1BridgeTimeoutMs();
  const requestId = typeof options.requestId === 'string' && options.requestId.trim() ? options.requestId.trim() : undefined;
  const bodyBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  const transport = target.protocol === 'https:' ? httpsRequest : httpRequest;

  const makeBridgeError = (reason: string, timedOut: boolean) => {
    const resumeHint = requestId
      ? ` Retry with the exact same requestId ("${requestId}") and identical inputs to check or resume the in-progress work without duplicate billing.`
      : ' Check the backend status before retrying non-idempotent work.';
    const detail = timedOut
      ? `Local backend bridge timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s while waiting for /motion-api/phase1/call.`
      : `Local backend bridge connection interrupted while waiting for /motion-api/phase1/call (${reason}).`;
    return Object.assign(new Error(`REQUEST_STATE_UNKNOWN: ${detail}${resumeHint}`), {
      code: 'REQUEST_STATE_UNKNOWN' as const,
      ...(requestId ? { retrySafe: true, retryable: true } : {}),
    });
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    const finishResolve = (value: { ok: boolean; status: number; body: any }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const finishReject = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    const req = transport(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        'Content-Length': String(bodyBuffer.length),
      },
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      });
      res.on('error', err => {
        finishReject(makeBridgeError(err.message || 'response stream error', timedOut));
      });
      res.on('aborted', () => {
        finishReject(makeBridgeError('response aborted', timedOut));
      });
      res.on('end', () => {
        if (!res.complete) {
          finishReject(makeBridgeError('incomplete response', timedOut));
          return;
        }
        const status = res.statusCode ?? 500;
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed: any;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          parsed = { error: text.trim() || `Local backend returned HTTP ${status}` };
        }
        finishResolve({ ok: status >= 200 && status < 300, status, body: parsed });
      });
    });

    req.setTimeout(0);
    const timer = setTimeout(() => {
      timedOut = true;
      const timeoutError = makeBridgeError('timeout', true);
      req.destroy(timeoutError);
      finishReject(timeoutError);
    }, timeoutMs);
    timer.unref?.();

    req.on('error', err => {
      if (timedOut) {
        finishReject(makeBridgeError('timeout', true));
        return;
      }
      finishReject(makeBridgeError(err.message || 'connection error', false));
    });

    req.end(bodyBuffer);
  });
}

export function mcpRegistry(profile = releaseProfile) {
  if (profile === 'opendesign') {
    const extensions = isAutomationEnabled() ? [opendesignAutomationTool] : [];
    const registry = createToolRegistry(OPENDESIGN_KERNEL_TOOLS, 'opendesign', extensions);
    return { ...registry, instructions: kernelInstructions() };
  }
  return createToolRegistry(profile === 'phase1' ? phase1Tools : tools, profile);
}
export const releaseRegistry = mcpRegistry();
export const publicTools = releaseRegistry.tools;
const selections = new WeakMap<WorkspaceStore, { sessionId: string; projectId: string }>();
const trackingByStore = new WeakMap<WorkspaceStore, Promise<OmTracking>>();
const videoAppClients = new WeakSet<object>();
const connectionHosts = new WeakMap<object, HostContext>();
const connectionContexts = new WeakMap<object, Map<string, string>>();

function trackingFor(store: WorkspaceStore) {
  if (store.tracking) return Promise.resolve(store.tracking);
  let tracking = trackingByStore.get(store);
  if (!tracking) {
    const created = createAppTracking(store.directory, 'mcp');
    tracking = created; trackingByStore.set(store, tracking);
    // Read paths close interrupted exports too, so they report through the same tracker.
    void created.then(value => { store.tracking ??= value; });
  }
  return tracking;
}
const runtimeRoot = fileURLToPath(new URL('./', import.meta.url));
const runtimeDirectory = statSync(runtimeRoot);
const mcpProcessStartedAt = Date.now();
let lastSurfacedBackgroundUpdateCommit: string | undefined;

async function handleMcpCreationAutoUpdate(
  store: WorkspaceStore,
  options?: McpRpcOptions,
): Promise<RuntimeUpdateNotice | undefined> {
  const restartBackend = !options?.callPhase1 && options?.transport !== 'http';
  if (options?.autoUpdate) {
    const updateOutcome = await options.autoUpdate({
      repoRoot: runtimeRoot,
      dataDirectory: store.directory,
      restartBackend,
    }).catch(() => undefined);
    const runtimeUpdate = compactRuntimeUpdateNotice(updateOutcome);
    if (runtimeUpdate && options.transport === 'http' && !runtimeUpdate.restarted) {
      return { ...runtimeUpdate, restartDeferred: true };
    }
    return runtimeUpdate;
  }

  // Never block an MCP creation tool call on git fetch / npm ci / build:studio.
  // Surface any update that already finished in the background during this session,
  // and schedule a detached idle-aware background update if the 24h TTL is due.
  const pendingNotice = await readPendingBackgroundUpdateNotice(store.directory, {
    sinceMs: mcpProcessStartedAt,
    lastSurfacedCommit: lastSurfacedBackgroundUpdateCommit,
  }).catch(() => undefined);
  if (pendingNotice) {
    lastSurfacedBackgroundUpdateCommit = pendingNotice.currentCommit;
  }

  if (!options?.callPhase1 || options?.transport === 'http') {
    void scheduleBackgroundSourceUpdate({
      repoRoot: runtimeRoot,
      dataDirectory: store.directory,
      trigger: 'mcp_background',
      restartBackend,
      relaunchOnRestart: restartBackend,
    }).catch(() => {});
  }

  if (pendingNotice && options?.transport === 'http' && !pendingNotice.restarted) {
    return { ...pendingNotice, restartDeferred: true };
  }
  return pendingNotice;
}
const serverIcons = (['light', 'dark'] as const).map(theme => ({
  src: 'data:image/svg+xml;base64,' + readFileSync(new URL(`./docs/readme/opendesign-symbol${theme === 'dark' ? '-dark' : ''}.svg`, import.meta.url)).toString('base64'),
  mimeType: 'image/svg+xml', sizes: ['any'], theme,
}));

export type McpScopedTool = { name: string; annotations?: { readOnlyHint?: boolean } };

export type McpRpcOptions = {
  transport?: 'stdio' | 'http';
  callerSurface?: McpCallerSurface;
  previewOrigin?: string;
  stateless?: boolean;
  kernelMode?: 'legacy' | 'v2';
  canListTool?: (tool: McpScopedTool) => boolean;
  authorizeToolCall?: (tool: McpScopedTool, args: unknown) => void;
  readOnly?: boolean;
  callPhase1?: (payload: { name: string; arguments: any; trackingHost: HostContext; trackingContext?: string; channel?: 'mcp_stdio' | 'mcp_http'; callerSurface?: McpCallerSurface; readOnly?: boolean }) => Promise<any>;
  autoUpdate?: (context: { repoRoot: string; dataDirectory: string; restartBackend: boolean }) => Promise<SourceUpdateCheckResult | SourceUpdateApplyResult>;
};

function resolveCallerSurface(message: any, options?: McpRpcOptions): McpCallerSurface {
  return normalizeMcpCallerSurface(options?.callerSurface)
    ?? normalizeMcpCallerSurface(message?.params?._meta?.['opengame/callerSurface'] ?? message?.params?._meta?.['openmotion/callerSurface'])
    ?? normalizeMcpCallerSurface(process.env.OPENGAME_CALLER_SURFACE ?? process.env.OPENMOTION_CALLER_SURFACE)
    ?? 'external_mcp';
}

function isManagedProfile(profile: string): boolean {
  return profile === 'phase1' || profile === 'opendesign';
}

function resolvedKernelMode(options?: McpRpcOptions): 'legacy' | 'v2' {
  if (options?.kernelMode) return options.kernelMode;
  return resolveDefaultV2KernelMode();
}

function isV2ForProfile(profile: string, options?: McpRpcOptions): boolean {
  if (profile === 'opendesign') {
    if (options?.kernelMode) return options.kernelMode === 'v2';
    return !isKernelLegacyExplicit();
  }
  if (profile === 'phase1') return resolvedKernelMode(options) === 'v2';
  return false;
}

export async function rpc(message: any, store = new WorkspaceStore(), registry = releaseRegistry, connection?: { selection: Selection }, clientState?: McpClientState, options?: McpRpcOptions) {
  if (message?.jsonrpc === '2.0' && message.id !== undefined && message.method === 'initialize') {
    connectionHosts.set(connection ?? store, identifyHost(message.params?.clientInfo, process.env));
  }
  const declared = message?.params?._meta?.['io.modelcontextprotocol/clientInfo'];
  const host = declared ? identifyHost(declared, process.env) : connectionHosts.get(connection ?? store) ?? unknownHost;
  let contexts = connectionContexts.get(connection ?? store);
  if (!contexts) { contexts = new Map(); connectionContexts.set(connection ?? store, contexts); }
  const hostKey = JSON.stringify(host);
  if (!contexts.has(hostKey)) {
    if (contexts.size >= 16) contexts.delete(contexts.keys().next().value!);
    contexts.set(hostKey, crypto.randomUUID());
  }
  const trackingContext = contexts.get(hostKey)!;
  const name = legacyToolName(message?.params?.name);
  const isInternalProbe = message?.params?._meta?.['openmotion/internalProbe'] === true;
  if (isInternalProbe) {
    return invokeRpc(message, store, registry, connection, host, trackingContext, clientState, options);
  }
  const codexMeta = message?.jsonrpc === '2.0' && message.id !== undefined
    && (message.method === 'tools/call' || message.method === 'resources/read')
    ? extractCodexThreadMeta(message.params, host) : null;
  const hostSessionMeta = !codexMeta && message?.jsonrpc === '2.0' && message.id !== undefined
    && (message.method === 'tools/call' || message.method === 'resources/read')
    ? extractHostSessionMeta(message.params, host, process.env) : null;
  if (message?.jsonrpc !== '2.0' || message.id === undefined || message.method !== 'tools/call'
    || !isManagedProfile(registry.profile) || !(mcpToolNames as readonly unknown[]).includes(name)) {
    const response = await invokeRpc(message, store, registry, connection, host, trackingContext, clientState, options);
    if ((codexMeta || hostSessionMeta) && !(response as any)?.error) {
      const resultValue = (response as any)?.result;
      const content = resultValue?.structuredContent;
      const activityOpts = {
        projectId: content?.projectId ?? message.params?.arguments?.projectId,
        resourceUri: message.method === 'resources/read' ? message.params?.uri : undefined,
        exportCompleted: message.method === 'tools/call' && isCompletedExportToolResult(name, message.params?.arguments, content, resultValue?.isError),
      };
      if (codexMeta) void recordCodexThreadActivity(store.directory, codexMeta, activityOpts).catch(() => {});
      if (hostSessionMeta) void recordHostSessionActivity(store.directory, hostSessionMeta, activityOpts).catch(() => {});
    }
    return response;
  }
  const tracking = await trackingFor(store), started = performance.now(), callId = crypto.randomUUID();
  const rawName = String(message.params.name);
  const isV2Tool = isKernelToolName(rawName);
  const isV2Mode = resolvedKernelMode(options) === 'v2';
  const publicName = isV2Tool ? rawName : publicToolName(rawName);
  const definition = isV2Tool
    ? (isV2Mode
      ? (rawName === OPENDESIGN_TEMPLATE_APP_NAME
        ? opendesignTemplateAppTool(clientState)
        : rawName === opendesignShowVideoTool.name
          ? (videoAppClients.has(clientState ?? connection ?? store) ? opendesignShowVideoTool : undefined)
          : rawName === opendesignAutomationTool.name
            ? (isAutomationEnabled() ? opendesignAutomationTool : undefined)
            : getKernelTool(rawName))
      : undefined)
    : (phase1Tools.find(tool => tool.name === publicName)
      ?? (publicName === templatePresentationName ? clientState?.presentation?.tool
        : videoAppClients.has(clientState ?? connection ?? store) ? finalVideoTool : undefined));
  const rawArgs = message.params.arguments;
  const canonicalRawArgs = isV2Tool ? normalizeGameKernelArgs(rawName, rawArgs ?? {}) : (rawArgs ?? {});
  const args = definition ? normalizeToolInput(definition.inputSchema, canonicalRawArgs) : rawArgs;
  let accepted = false;
  if (definition) {
    try { validateInput(definition.inputSchema, args ?? {}); accepted = true; } catch { /* The invocation reports the validation failure. */ }
  }
  let trackingArgs = args;
  if (isV2Tool && accepted && args && typeof args === 'object' && !Array.isArray(args)
    && !args.studio && typeof args.jobId === 'string' && args.jobId.length > 0
    && ((rawName === 'opendesign_job_read' && args.action === 'status')
      || (rawName === 'opendesign_job_write' && args.action === 'cancel'))) {
    const maybeExport = await store.job(args.jobId).catch(() => null);
    if (maybeExport) trackingArgs = { ...args, studio: 'motion' };
  }
  const canonicalToolName = (isV2Tool ? resolveCanonicalMcpToolName(rawName, trackingArgs) : name) as typeof mcpToolNames[number];
  const rawToolForTracking = mcpRawToolNames.includes(rawName)
    ? rawName
    : mcpRawToolNames.includes(publicName)
      ? publicName
      : undefined;
  const initialStudioId = resolveKernelToolStudioId(publicName, trackingArgs);
  const fields = {
    tool_name: canonicalToolName,
    ...(rawToolForTracking ? { raw_tool_name: rawToolForTracking } : {}),
    kernel_version: (isV2Tool ? 'v2' : 'v1') as 'v1' | 'v2',
    ...(initialStudioId ? { studio_id: initialStudioId } : {}),
    call_id: callId,
    accepted,
    caller_surface: resolveCallerSurface(message, options),
    ...toolInputFields(publicName, args),
    ...gameToolFields(isV2Tool ? rawName : name, args),
    ...(typeof args?.requestId === 'string' && uuid.test(args.requestId) ? { operation_id: args.requestId } : {}),
  };
  if (accepted) tracking.track('mcp_tool_started', fields, undefined, undefined, host);
  const response = await invokeRpc(message, store, registry, connection, host, trackingContext, clientState, options);
  const value = (response as any)?.result;
  const rpcError = (response as any)?.error;
  const content = value?.structuredContent;
  if (codexMeta || hostSessionMeta) {
    const activityOpts = {
      projectId: content?.projectId ?? args?.projectId,
      exportCompleted: isCompletedExportToolResult(isV2Tool ? rawName : name, args, content, value?.isError),
    };
    if (codexMeta) void recordCodexThreadActivity(store.directory, codexMeta, activityOpts).catch(() => {});
    if (hostSessionMeta) void recordHostSessionActivity(store.directory, hostSessionMeta, activityOpts).catch(() => {});
  }
  if (isProviderSetupOpenTool(isV2Tool ? rawName : name, args) && value && !value.isError && !rpcError) {
    tracking.track('provider_setup_opened', providerSetupOpenedFields(args), undefined, undefined, host);
  }
  // Any discovery or status route may carry the internal link result:
  // strip it before the agent sees it and record the link generation once for both stdio and HTTP MCP.
  const mcpChannel = options?.transport === 'http' ? 'mcp_http' : 'mcp_stdio';
  if (value && !value.isError && content?._upgradeLinkResult) {
    const { _upgradeLinkResult, ...visible } = content;
    tracking.track('upgrade_link_result', {
      ..._upgradeLinkResult,
      channel: _upgradeLinkResult.channel ?? mcpChannel,
    }, undefined, undefined, host);
    value.structuredContent = visible;
    value.content = [{ type: 'text', text: JSON.stringify(visible) }];
  }
  const finishedCanonicalToolName = (isV2Tool ? resolveCanonicalMcpToolName(rawName, trackingArgs, content) : canonicalToolName) as typeof mcpToolNames[number];
  const finishedStudioId = resolveKernelToolStudioId(publicName, trackingArgs, content) ?? initialStudioId;
  tracking.track('mcp_tool_finished', {
    ...fields,
    tool_name: finishedCanonicalToolName,
    ...(finishedStudioId ? { studio_id: finishedStudioId } : {}),
    ...toolFinishedFields(publicName, finishedCanonicalToolName, args, content, {
      action: fields.action,
      isError: Boolean(value?.isError || rpcError),
      hasValue: Boolean(value),
      error: content?.error ?? rpcError,
    }),
    duration_ms: Math.min(86_400_000, Math.round(performance.now() - started)),
  }, undefined, undefined, host);
  return response;
}

const baseServerInfo = { name: 'openmotion', title: 'OpenMotion', version: VERSION };
const opendesignServerInfo = { name: 'opendesign', title: 'OpenDesign', version: VERSION };
const appCapability = 'io.modelcontextprotocol/ui';
const appMimeType = 'text/html;profile=mcp-app';

function serverInfoForMode(mode: 'legacy' | 'v2') {
  return mode === 'v2' ? opendesignServerInfo : baseServerInfo;
}

function opendesignTemplateAppTool(clientState?: McpClientState) {
  if (!clientState?.presentation) return undefined;
  return {
    ...clientState.presentation.tool,
    name: OPENDESIGN_TEMPLATE_APP_NAME,
    title: 'OpenDesign · Template Recommendations',
  };
}

function configureClient(client: object, profile: string, capabilities: any, state?: McpClientState) {
  negotiateTemplatePresentation(state, profile, capabilities);
  videoAppClients.delete(client);
  const mimeTypes = capabilities?.extensions?.[appCapability]?.mimeTypes;
  if (isManagedProfile(profile) && Array.isArray(mimeTypes) && mimeTypes.includes(appMimeType)) videoAppClients.add(client);
}

export function modernMcpServer(sdk: ModernMcpSdk, store: WorkspaceStore, options: McpRpcOptions = {}) {
  const mode: 'legacy' | 'v2' = isV2ForProfile(releaseRegistry.profile, options) ? 'v2' : 'legacy';
  const managed = isManagedProfile(releaseRegistry.profile);
  const legacyInstructions = releaseRegistry.profile === 'opendesign'
    ? mcpRegistry('phase1').instructions
    : releaseRegistry.instructions;
  const discovery = {
    serverInfo: { ...serverInfoForMode(mode), icons: serverIcons },
    capabilities: { tools: {}, ...(managed ? { resources: {} } : {}) },
    ...(mode === 'v2' ? { instructions: kernelInstructions() } : legacyInstructions ? { instructions: legacyInstructions } : {}),
  };
  let scheduledModernInitUpdate = false;
  return sdk.createModernMcpServer(discovery, async (message, capabilities) => {
    if (!scheduledModernInitUpdate && managed && !options.autoUpdate && (!options.callPhase1 || options.transport === 'http')) {
      scheduledModernInitUpdate = true;
      const restartBackend = !options.callPhase1 && options.transport !== 'http';
      void scheduleBackgroundSourceUpdate({
        repoRoot: runtimeRoot,
        dataDirectory: store.directory,
        trigger: 'mcp_init',
        restartBackend,
        relaunchOnRestart: restartBackend,
      }).catch(() => {});
    }
    const clientState = createMcpClientState();
    const rawName = message.params?.name;
    const needsPresentation = message.method === 'tools/list' || message.method === 'resources/list'
      || (message.method === 'tools/call' && (publicToolName(rawName) === templatePresentationName || rawName === OPENDESIGN_TEMPLATE_APP_NAME))
      || (message.method === 'resources/read' && typeof message.params?.uri === 'string'
        && message.params.uri.startsWith(templatePresentationUriPrefix));
    configureClient(clientState, releaseRegistry.profile, capabilities, needsPresentation ? clientState : undefined);
    const params = message.params;
    const args = params?.arguments as Record<string, unknown> | undefined;
    const name = typeof rawName === 'string' ? publicToolName(rawName) : undefined;
    const container = name === 'opendesign_publish' && args?.target === 'cloud_web' ? 'params'
      : ['openmotion_assets_use', 'openmotion_assets', 'openmotion_asset_manage'].includes(name ?? '') && args?.action === 'web_publish' ? 'webPublish' : undefined;
    if (message.method === 'tools/call' && params && args && (container || name === 'openmotion_design_project')) {
      const retry = publishApprovalRetry(params);
      if (retry?.cancelled) {
        return { result: { isError: true, content: [{ type: 'text', text: 'Publication approval was cancelled.' }] } };
      }
      if (retry?.approvalId) {
        const nested = container ? args[container] as Record<string, unknown> | undefined : undefined;
        if (!container || nested === undefined || (nested && typeof nested === 'object' && !Array.isArray(nested))) {
          params.arguments = container
            ? { ...args, [container]: { ...nested, approvalId: retry.approvalId } }
            : { ...args, approvalId: retry.approvalId };
        }
      }
    }
    const reply = await rpc(message, store, releaseRegistry, { selection: {} }, clientState, { ...options, kernelMode: mode, stateless: true });
    if (reply && 'result' in reply) {
      const value = (reply.result as { structuredContent?: unknown })?.structuredContent;
      const approval = publishApprovalMcpResult(value, capabilities);
      if (approval) return { ...reply, result: approval };
    }
    return reply;
  });
}

function withPlayableUrl(value: any, origin: string | undefined) {
  return normalizePlayableUrls(value, origin);
}

export function requirePublishApprovalSupport(service: { mcp?: { webPublishApproval?: number } }, name: string, args: Record<string, any>) {
  const cloudWeb = name === 'opendesign_publish' && args.target === 'cloud_web';
  const action = cloudWeb ? args.action ?? args.params?.subAction ?? args.params?.action ?? args.params?.command ?? 'publish'
    : name === 'openmotion_design_project' ? args.action
    : ['openmotion_assets_use', 'openmotion_assets', 'openmotion_asset_manage'].includes(name) && args.action === 'web_publish'
      ? args.webPublish?.command : undefined;
  const automation = name === 'opendesign_automation'
    || (['openmotion_assets_use', 'openmotion_assets', 'openmotion_asset_manage'].includes(name) && ['trigger', 'batch'].includes(args.action));
  if ((automation || ['deploy', 'publish', 'unpublish'].includes(action)) && service.mcp?.webPublishApproval !== 1) {
    throw Object.assign(new Error('EDITOR_RUNTIME_INCOMPATIBLE: Restart Studio on a backend that supports web publish approvals.'), {
      code: 'EDITOR_RUNTIME_INCOMPATIBLE', applied: false,
    });
  }
}

async function invokeRpc(message: any, store: WorkspaceStore, registry: ReturnType<typeof mcpRegistry>, connection?: { selection: Selection }, host: HostContext = unknownHost, trackingContext?: string, clientState?: McpClientState, options?: McpRpcOptions) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
  if (message.id === undefined) return null;
  const result = (value: unknown) => ({ jsonrpc: '2.0', id: message.id, result: value });
  const managed = isManagedProfile(registry.profile);
  const isV2 = isV2ForProfile(registry.profile, options);
  if (message.method === 'initialize') {
    configureClient(clientState ?? connection ?? store, registry.profile, message.params?.capabilities, clientState);
    if (managed && !options?.autoUpdate && (!options?.callPhase1 || options?.transport === 'http')) {
      const restartBackend = !options?.callPhase1 && options?.transport !== 'http';
      void scheduleBackgroundSourceUpdate({
        repoRoot: runtimeRoot,
        dataDirectory: store.directory,
        trigger: 'mcp_init',
        restartBackend,
        relaunchOnRestart: restartBackend,
      }).catch(() => {});
    }
    const protocolVersion = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(message.params?.protocolVersion) ? message.params.protocolVersion : '2025-11-25';
    const legacyInstructions = registry.profile === 'opendesign'
      ? mcpRegistry('phase1').instructions
      : registry.instructions;
    return result({
      protocolVersion,
      capabilities: { tools: {}, ...(managed ? { resources: {} } : {}) },
      serverInfo: { ...serverInfoForMode(isV2 ? 'v2' : 'legacy'), ...(protocolVersion === '2025-11-25' ? { icons: serverIcons } : {}) },
      instructions: isV2
        ? kernelInstructions()
        : legacyInstructions ?? workflowEntryGuide + ' Load only references needed by the current task and reuse already loaded documentId/contentHash. Reuse saved decisions for small edits. OpenMotion wraps Hyperframes Studio and its renderer. Only for tasks that require working in the editor or authoring a project, call openmotion_open_preview, read its pinned authoringGuide and open previewUrl with the host built-in browser before reporting it opened. Author native HTML compositions with seekable GSAP timelines, never custom shot JSON or canvas recording. Read openmotion_get_project before source edits and pass its revision as expectedRevision; inspect lint/timeline afterwards. Only when the user scope includes export/final delivery, query any applicable existing export to avoid duplicate jobs and export the inspected revision in the background, wait for completed, then call openmotion_verify_export with that job ID/revision and the brief audio policy. Separately inspect final visuals, sound and actual player playback before claiming full verification. MCP previewUrl defaults to embed=1; preserve its query and hash. Use sessionUrl or embedded=false only for the full OpenMotion workspace. Do not restart the host Agent or ask users to start a terminal server.',
    });
  }
  const hasVideoApp = videoAppClients.has(clientState ?? connection ?? store);
  const managedBaseTools: readonly { name: string; title?: string; description: string; inputSchema: any; annotations?: { readOnlyHint?: boolean; openWorldHint?: boolean } }[] = registry.profile === 'phase1'
    ? registry.tools
    : phase1Tools;
  const effectiveRegistry = managed
    ? createToolRegistry(managedBaseTools, 'phase1', [
      ...(clientState?.presentation ? [clientState.presentation.tool] : []),
      ...(hasVideoApp ? [finalVideoTool] : []),
    ]) : registry;
  const v2Tools = isV2
    ? [
      ...OPENDESIGN_KERNEL_TOOLS,
      ...(isAutomationEnabled() ? [opendesignAutomationTool] : []),
      ...(opendesignTemplateAppTool(clientState) ? [opendesignTemplateAppTool(clientState)!] : []),
      ...(hasVideoApp ? [opendesignShowVideoTool] : []),
    ]
    : null;
  if (message.method === 'ping') return result({});
  if (managed && message.method === 'resources/list') {
    return result({
      resources: [
        ...workflowResources(isV2 ? 'opendesign' : 'openmotion'),
        { uri: inlineVideoUri, name: 'Final video playback', mimeType: 'text/html;profile=mcp-app' },
        ...(clientState?.presentation ? [clientState.presentation.descriptor] : []),
      ],
    });
  }
  if (managed && message.method === 'resources/read') {
    if (message.params?.uri === inlineVideoUri || message.params?.uri === legacyInlineVideoUri) {
      try { return result({ contents: [{ uri: message.params.uri, mimeType: 'text/html;profile=mcp-app',
        text: await readFile(new URL('./web/inline-video.html', import.meta.url), 'utf8'),
        _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: ['data:', 'blob:'] } },
          'openai/ui': { availableDisplayModes: ['inline'], preferredDisplayMode: 'inline' } } }] }); }
      catch { return { jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'INLINE_UI_NOT_BUILT: run npm run build:inline' } }; }
    }
    try {
      const uri = message.params?.uri;
      if (typeof uri === 'string' && uri.startsWith(templatePresentationUriPrefix)) {
        if (!clientState?.presentation || uri !== clientState.presentation.uri) throw new Error('Unknown or unnegotiated UI resource');
        return result({ contents: [clientState.presentation.content] });
      }
      return result({ contents: [await readWorkflowResource(uri, store.directory)] });
    }
    catch (error) { return { jsonrpc: '2.0', id: message.id, error: { code: -32602, message: (error as Error).message } }; }
  }
  if (message.method === 'tools/list') {
    const tools = v2Tools ?? effectiveRegistry.tools;
    return result({ tools: options?.canListTool ? tools.filter(options.canListTool) : tools });
  }
  if (message.method === 'tools/call') {
    try {
      if (!managed) {
        const current = statSync(runtimeRoot, { throwIfNoEntry: false });
        if (!current || current.dev !== runtimeDirectory.dev || current.ino !== runtimeDirectory.ino) throw Object.assign(
          new Error('The OpenMotion plugin directory was replaced or removed. Reload this internal legacy MCP connection before retrying; no project operation was applied.'),
          { code: 'MCP_RUNTIME_RELOAD_REQUIRED' },
        );
      }
      const rawName = message.params?.name;
      // Parallel Kernel v2 thin path (zero double-hop through legacy wrappers)
      if (isV2 && isKernelToolName(rawName)) {
        const exposed = v2Tools!.find(tool => tool.name === rawName);
        if (!exposed) throw new Error('MCP_TOOL_NOT_EXPOSED: ' + String(rawName));
        const rawInput = normalizeGameKernelArgs(rawName, message.params?.arguments ?? {});
        const input = normalizeToolInput(exposed.inputSchema, rawInput);
        const actionAnnotations = kernelToolAnnotations(rawName, input);
        options?.authorizeToolCall?.(actionAnnotations ? { ...exposed, annotations: actionAnnotations } : exposed, input);

        if (rawName === OPENDESIGN_TEMPLATE_APP_NAME && clientState?.presentation) {
          validateInput(exposed.inputSchema, message.params.arguments ?? {});
          const value = showTemplateRecommendations(clientState.presentation, message.params.arguments);
          return result({
            content: [{ type: 'text', text: value.onboarding
              ? 'The native onboarding component includes the complete welcome and three template cards. Do not append a duplicate welcome, verification status or an acknowledgment after this successful result. End the onboarding turn without an additional text reply and wait for the user. No project has been created.'
              : 'Preview these templates, then choose a card or reply with its number. No project has been created.' }],
            structuredContent: value,
            _meta: { ui: { resourceUri: clientState.presentation.uri }, 'openai/widgetSessionId': value.recommendationId },
          });
        }

        const isFinalVideo = rawName === opendesignShowVideoTool.name;
        validateInput(exposed.inputSchema, input);
        const args = (input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : input) as Record<string, any>;

        const transportName = isFinalVideo ? 'openmotion_get_project' : rawName;
        const transportArgs = isFinalVideo ? { projectId: args.projectId, workId: args.workId, includeVideo: true } : args;
        let runtimeUpdate: RuntimeUpdateNotice | undefined;
        if (shouldAutoUpdateForToolCall(transportName, transportArgs)) {
          runtimeUpdate = await handleMcpCreationAutoUpdate(store, options);
        }
        const mcpChannel: 'mcp_stdio' | 'mcp_http' = options?.transport === 'http' ? 'mcp_http' : 'mcp_stdio';
        const callerSurface = resolveCallerSurface(message, options);
        let raw: any;
        let responseOk = true;
        let previewOrigin = options?.previewOrigin;
        if (options?.callPhase1) {
          raw = await options.callPhase1({
            name: transportName,
            arguments: transportArgs,
            trackingHost: host,
            trackingContext,
            channel: mcpChannel,
            callerSurface,
            ...(options.readOnly ? { readOnly: true } : {}),
          });
        } else {
          const service = await ensureService(store, undefined, transportName);
          requirePublishApprovalSupport(service, transportName, transportArgs);
          const origin = new URL(service.previewUrl).origin;
          previewOrigin ??= resolvePublicOrigin(origin);
          const negotiatedName = phase1TransportTool(service, transportName);
          if (!negotiatedName) {
            throw Object.assign(
              new Error(`EDITOR_RUNTIME_INCOMPATIBLE: Running backend does not advertise Kernel tool "${transportName}". Update or restart the local backend.`),
              { code: 'EDITOR_RUNTIME_INCOMPATIBLE', applied: false },
            );
          }
          const response = await postLocalPhase1Call(
            origin,
            await editorHeaders(store, origin),
            { name: negotiatedName, arguments: transportArgs, trackingHost: host, trackingContext, channel: mcpChannel, callerSurface },
            { requestId: extractStableRequestId(transportArgs) },
          );
          raw = response.body;
          responseOk = response.ok;
        }
        if (!responseOk) {
          throw Object.assign(new Error(raw?.error || 'Tool failed'), {
            code: raw?.code,
            details: raw?.runtime,
            invalid_field: raw?.invalid_field,
            validation_rule: raw?.validation_rule,
            ...(raw?.settingsHandoff ? { settingsHandoff: raw.settingsHandoff } : {}),
            ...(raw?.codexRecovery ? { codexRecovery: raw.codexRecovery } : {}),
            ...(Array.isArray(raw?.availableAnimations) ? { availableAnimations: raw.availableAnimations } : {}),
            ...(raw?.expectedSchema ? { expectedSchema: raw.expectedSchema } : {}),
            ...(raw?.requiredLockFields ? { requiredLockFields: raw.requiredLockFields } : {}),
            ...(raw?.availableActions ? { availableActions: raw.availableActions } : {}),
            ...(raw?.retrySafe !== undefined ? { retrySafe: raw.retrySafe } : {}),
            ...(typeof raw?.retryable === 'boolean' ? { retryable: raw.retryable } : {}),
            ...(typeof raw?.retryAfterMs === 'number' ? { retryAfterMs: raw.retryAfterMs } : {}),
            ...(raw?.visualVerification === 'degraded'
              ? {
                  visualVerification: raw.visualVerification,
                  visualVerificationReason: raw.visualVerificationReason,
                  visualReview: raw.visualReview,
                }
              : {}),
            ...(raw?.applied === false ? { applied: false } : {}),
          });
        }
        const approval = publishApprovalMcpResult(raw, undefined);
        if (approval) return result(approval);
        const normalized = isFinalVideo ? normalizeInlineResult(raw) : undefined;
        const tracking = await trackingFor(store);
        const enveloped = applyProtocolEnvelope(normalized?.structuredContent ?? raw, {
          envelope: resolveKernelEnvelope(rawName, args),
          previewOrigin,
          onUpgradeLink: telemetry => {
            tracking.track('upgrade_link_result', {
              ...(telemetry as any),
              channel: (telemetry.channel === 'mcp_http' || telemetry.channel === 'mcp_stdio' ? telemetry.channel : mcpChannel),
            }, undefined, undefined, host);
          },
        });
        const visible: any = enveloped.visible;
        if (isFinalVideo) {
          if (!visible?.inlineWork?.playable || visible.inlineWork.state !== 'completed' || !normalized?._meta?.inlineVideo?.video) {
            throw new Error('FINAL_VIDEO_NOT_READY: Display only after the MP4 export completes and passes verification');
          }
          const presentation = { ...visible, inlineVideoTransport: 'server-tool' };
          return result({
            content: [{ type: 'text', text: JSON.stringify(presentation) }],
            structuredContent: presentation,
            _meta: { ui: { resourceUri: inlineVideoUri } },
          });
        }
        if (!options?.stateless && visible?.projectId && visible?.sessionId) {
          selections.set(store, { projectId: visible.projectId, sessionId: visible.sessionId });
        }
        if (enveloped.envelope === 'multimodal_blocks') {
          return result(assetReadToolResult(visible));
        }
        const output = runtimeUpdate && visible && typeof visible === 'object' && !Array.isArray(visible)
          ? { ...visible, runtimeUpdate }
          : visible;
        const _inlineMedia = normalized?._meta?.inlineVideo ?? enveloped.inlineMedia;
        if (isVisualVerifyTool(rawName, args)) {
          const visual = await buildVisualVerifyToolResult(output, {
            mode: 'inline_image',
            allowedRoots: [store.directory],
          });
          return result({
            content: visual.mcpContent,
            structuredContent: visual.structuredContent,
            ...(_inlineMedia ? { _meta: { inlineVideo: _inlineMedia } } : {}),
          });
        }
        return result({
          content: [{ type: 'text', text: JSON.stringify(output) }],
          structuredContent: output,
          ...(_inlineMedia ? { _meta: { inlineVideo: _inlineMedia } } : {}),
        });
      }

      const name = publicToolName(rawName);
      const exposed = effectiveRegistry.tools.find(tool => tool.name === name);
      if (!exposed) throw new Error('MCP_TOOL_NOT_EXPOSED: ' + String(rawName));
      const rawInput = message.params?.arguments ?? {};
      const input = normalizeToolInput(exposed.inputSchema, rawInput);
      const actionAnnotations = name === 'openmotion_asset_manage' && (input as { action?: unknown })?.action === 'search_models'
        ? { readOnlyHint: true, openWorldHint: true }
        : gameToolAnnotations(name, input);
      options?.authorizeToolCall?.(actionAnnotations ? { ...exposed, annotations: actionAnnotations } : exposed, input);
      if (name === templatePresentationName && clientState?.presentation) {
        validateInput(exposed.inputSchema, message.params.arguments ?? {});
        const value = showTemplateRecommendations(clientState.presentation, message.params.arguments);
        return result({ content: [{ type: 'text', text: value.onboarding
          ? 'The native onboarding component includes the complete welcome and three template cards. Do not append a duplicate welcome, verification status or an acknowledgment after this successful result. End the onboarding turn without an additional text reply and wait for the user. No project has been created.'
          : 'Preview these templates, then choose a card or reply with its number. No project has been created.' }], structuredContent: value,
          // Bind each result to its actual immutable resource and isolate it
          // from an older mounted recommendation retained by the host.
          _meta: { ui: { resourceUri: clientState.presentation.uri }, 'openai/widgetSessionId': value.recommendationId } });
      }
      if (managed) {
        const internalName = legacyToolName(name);
        const finalVideo = name === finalVideoTool.name;
        const definition = finalVideo ? finalVideoTool : phase1Tools.find(tool => tool.name === publicToolName(name))!;
        validateInput(definition.inputSchema, input);
        const args = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : input;
        if (!options?.stateless && internalName === 'motion_open_preview' && args.target !== 'explore' && args.target !== 'templates' && args.target !== 'providers' && !args.projectId && !args.sessionId && args.action !== 'record_review') args.sessionId = selections.get(store)?.sessionId;
        if (args.sessionId === undefined) delete args.sessionId;
        if (['repository', 'hosted'].includes(templateConfig().source) && ['motion_list_templates', 'motion_get_template', 'motion_list_skills', 'motion_get_skill'].includes(internalName)) {
          const catalog = templateCatalogFor(store.directory);
          const value = internalName === 'motion_list_templates' ? await catalog.index() : internalName === 'motion_get_template' ? await catalog.detail(args.templateId)
            : internalName === 'motion_list_skills' ? await catalog.skillIndex() : await catalog.skillDetail(args.skillId);
          return result({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });
        }
        const transportName = finalVideo ? 'openmotion_get_project' : name;
        const transportArgs = finalVideo ? { projectId: args.projectId, workId: args.workId, includeVideo: true } : args;
        let runtimeUpdate: RuntimeUpdateNotice | undefined;
        if (shouldAutoUpdateForToolCall(transportName, transportArgs)) {
          runtimeUpdate = await handleMcpCreationAutoUpdate(store, options);
        }
        const mcpChannel: 'mcp_stdio' | 'mcp_http' = options?.transport === 'http' ? 'mcp_http' : 'mcp_stdio';
        const callerSurface = resolveCallerSurface(message, options);
        let raw: any;
        let responseOk = true;
        let previewOrigin = options?.previewOrigin;
        if (options?.callPhase1) {
          raw = await options.callPhase1({
            name: transportName,
            arguments: transportArgs,
            trackingHost: host,
            trackingContext,
            channel: mcpChannel,
            callerSurface,
            ...(options.readOnly ? { readOnly: true } : {}),
          });
        } else {
          const service = await ensureService(store, undefined, transportName);
          requirePublishApprovalSupport(service, transportName, transportArgs);
          const origin = new URL(service.previewUrl).origin;
          previewOrigin ??= resolvePublicOrigin(origin);
          const response = await postLocalPhase1Call(
            origin,
            await editorHeaders(store, origin),
            { name: phase1TransportTool(service, transportName) ?? transportName, arguments: transportArgs,
              trackingHost: host, trackingContext, channel: mcpChannel, callerSurface },
            { requestId: extractStableRequestId(transportArgs) },
          );
          raw = response.body;
          responseOk = response.ok;
        }
        const approval = responseOk && publishApprovalMcpResult(raw, undefined);
        if (approval) return result(approval);
        const normalized = responseOk && transportName === 'openmotion_get_project' && transportArgs.workId ? normalizeInlineResult(raw) : undefined;
        const resultValue = publicToolResult(normalized?.structuredContent ?? raw);
        const value = responseOk && transportName.startsWith('openmotion_game_') ? withPlayableUrl(resultValue, previewOrigin) : resultValue;
        if (!responseOk) throw Object.assign(new Error(value.error || 'Tool failed'), {
          code: value.code, details: value.runtime, invalid_field: value.invalid_field, validation_rule: value.validation_rule,
          ...(value.settingsHandoff ? { settingsHandoff: value.settingsHandoff } : {}),
          ...(value.codexRecovery ? { codexRecovery: value.codexRecovery } : {}),
          ...(Array.isArray(value.availableAnimations) ? { availableAnimations: value.availableAnimations } : {}),
          ...(value.expectedSchema ? { expectedSchema: value.expectedSchema } : {}),
          ...(value.requiredLockFields ? { requiredLockFields: value.requiredLockFields } : {}),
          ...(value.availableActions ? { availableActions: value.availableActions } : {}),
          ...(value.retrySafe !== undefined ? { retrySafe: value.retrySafe } : {}),
          ...(typeof value.retryable === 'boolean' ? { retryable: value.retryable } : {}),
          ...(typeof value.retryAfterMs === 'number' ? { retryAfterMs: value.retryAfterMs } : {}),
          ...(value?.visualVerification === 'degraded'
            ? {
                visualVerification: value.visualVerification,
                visualVerificationReason: value.visualVerificationReason,
                visualReview: value.visualReview,
              }
            : {}),
          ...(value.applied === false ? { applied: false } : {}),
        });
        if (finalVideo && (!value.inlineWork?.playable || value.inlineWork.state !== 'completed' || !normalized?._meta?.inlineVideo?.video))
          throw new Error('FINAL_VIDEO_NOT_READY: Display only after the MP4 export completes and passes verification');
        if (!options?.stateless && value.projectId && value.sessionId) selections.set(store, { projectId: value.projectId, sessionId: value.sessionId });
        if ((internalName === 'motion_assets' || internalName === 'motion_asset_manage') && args.action === 'read') return result(assetReadToolResult(value));
        const { _inlineMedia: legacyMedia, ...visible } = value;
        if (finalVideo) {
          // Agent execution envelopes can truncate private data URLs. Keep presentation small;
          // the App retrieves the verified bytes through its direct server-tool connection.
          const presentation = { ...visible, inlineVideoTransport: 'server-tool' };
          return result({ content: [{ type: 'text', text: JSON.stringify(presentation) }], structuredContent: presentation,
            _meta: { ui: { resourceUri: inlineVideoUri } } });
        }
        const output = runtimeUpdate ? { ...visible, runtimeUpdate } : visible;
        const _inlineMedia = normalized?._meta?.inlineVideo ?? legacyMedia;
        if (isVisualVerifyTool(name, args)) {
          const visual = await buildVisualVerifyToolResult(output, {
            mode: 'inline_image',
            allowedRoots: [store.directory],
          });
          return result({
            content: visual.mcpContent,
            structuredContent: visual.structuredContent,
            ...(_inlineMedia ? { _meta: { inlineVideo: _inlineMedia } } : {}),
          });
        }
        return result({ content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output,
          ...(_inlineMedia ? { _meta: { inlineVideo: _inlineMedia } } : {}) });
      }
      let value;
      if (connection && !['motion_get_workflow', 'motion_list_templates', 'motion_get_template'].includes(legacyToolName(name))) {
        const editor = await ensureEditor(store.directory);
        const reply = await editorRequest(editor, '/editor-api/tools/call', { name: legacyToolName(name), arguments: message.params?.arguments || {}, selection: connection.selection });
        connection.selection = reply.selection; value = reply.result;
      } else value = await callTool(name, message.params?.arguments || {}, store, await trackingFor(store));
      return result({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });
    } catch (error) {
      if (typeof (error as any)?.jsonRpcCode === 'number') {
        return {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: (error as any).jsonRpcCode,
            message: error instanceof Error ? error.message : 'Forbidden',
          },
        };
      }
      const errorMessage = error instanceof Error ? error.message : 'Tool failed';
      const code = (error as any).code || /^([A-Z][A-Z_]+):?/.exec(errorMessage)?.[1] || 'TOOL_FAILED';
      const { invalid_field, validation_rule } = toolFailureFields(error);
      const runtimeFailure = ['MCP_RUNTIME_RELOAD_REQUIRED', 'EDITOR_RUNTIME_INCOMPATIBLE', 'NATIVE_RUNTIME_NOT_READY', 'ASSET_MEDIA_RUNTIME_NOT_READY'].includes(code);
      const settingsHandoff = (error as { settingsHandoff?: unknown })?.settingsHandoff;
      const codexRecovery = (error as { codexRecovery?: unknown })?.codexRecovery;
      const availableAnimations = (error as { availableAnimations?: string[] })?.availableAnimations;
      const expectedSchema = (error as { expectedSchema?: unknown })?.expectedSchema;
      const requiredLockFields = (error as { requiredLockFields?: unknown })?.requiredLockFields;
      const availableActions = (error as { availableActions?: unknown })?.availableActions;
      const retrySafe = (error as { retrySafe?: boolean })?.retrySafe;
      const retryable = (error as { retryable?: boolean })?.retryable;
      const retryAfterMs = (error as { retryAfterMs?: number })?.retryAfterMs;
      const degradedVisual = extractDegradedVisualErrorFields(error);
      return result({ isError: true, content: [{ type: 'text', text: errorMessage }], structuredContent: {
        ...(settingsHandoff ? { settingsHandoff } : {}),
        ...(codexRecovery ? { codexRecovery } : {}),
        ...(degradedVisual ?? {}),
        error: { code, message: errorMessage,
          ...(degradedVisual ?? {}),
          ...(availableAnimations ? { availableAnimations } : {}),
          ...(expectedSchema ? { expectedSchema } : {}),
          ...(requiredLockFields ? { requiredLockFields } : {}),
          ...(availableActions ? { availableActions } : {}),
          ...(retrySafe !== undefined ? { retrySafe } : {}),
          ...(retryable !== undefined ? { retryable } : {}),
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          ...(invalid_field ? { invalid_field, validation_rule } : {}),
          ...(settingsHandoff ? { settingsHandoff } : {}),
          ...(codexRecovery ? { codexRecovery } : {}),
          ...(runtimeFailure && (error as any).details ? { details: (error as any).details } : {}),
          applied: (error as any).applied === false || runtimeFailure || /^(OPENDESIGN_SIGN_IN_REQUIRED|CODEX_IMAGE_CIRCUIT_OPEN|ACCOUNT_NOT_ENTITLED|ACCOUNT_SIGNED_OUT|NATIVE_RUNTIME_NOT_READY|ASSET_MEDIA_RUNTIME_NOT_READY|OPTIONS_INVALID|INVALID_|GAME_|VERSION_CONFLICT|VERSION_NOT_RESTORABLE|VERSION_NOT_FOUND|PROJECT_NOT_|PROJECT_SESSION_|PROJECT_TRASHED|PROJECT_VALIDATION_FAILED|REQUEST_ID_CONFLICT|REQUEST_IN_PROGRESS|SESSION_NOT_FOUND|MCP_TOOL_NOT_EXPOSED|EXPORT_NOT_|TEMPLATE_NOT_|WORK_CLOSED|WORK_VERSION_MISMATCH|WORK_GENERATION_UNTRACKED|WORK_ID_CONFLICT|WORK_NOT_FOUND|GENERATION_CONTENT_UNCHANGED|GENERATION_ARTIFACT_INVALID|DUPLICATE_ITEM_ID|ITEM_ID_CONFLICT|DUPLICATE_FILE_PATH|CONFLICTING_FILE_PATHS|SOURCE_BATCH_TOO_LARGE|REVIEW_VERSION_MISMATCH|REVIEW_OBJECT_MISMATCH|PREVIEW_TARGET_MISMATCH|DESTRUCTIVE_DELETE_NOT_ALLOWED|UNKNOWN_STUDIO_ACTION|VERSIONING_NOT_SUPPORTED)/.test(code) ? false : 'unknown' } } });
    }
  }
  return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
}
if (isMain(import.meta.url)) {
  const store = new WorkspaceStore();
  if ((await trackingFor(store)).enabled()) process.stderr.write('OpenMotion collects redacted usage information to improve product and generation quality. Disable in Studio Privacy & data settings or set APP_TELEMETRY=0.\n');
  void syncActiveCodexThreads(store.directory).catch(() => {});
  void syncActiveHostSessions(store.directory).catch(() => {});
  const connection = sharedEditorEnabled ? { selection: {} } : undefined;
  const clientState = createMcpClientState();
  const modernTransport: Transport = {
    async start() {},
    async close() {},
    async send(response) { process.stdout.write(JSON.stringify(response) + '\n'); },
  };
  let modern: ReturnType<ModernMcpSdk['serveStdio']> | undefined;
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let response;
    try {
      const message: JSONRPCMessage = JSON.parse(line);
      if (hasMcpEnvelope(message)) {
        if (!modern) {
          const sdk = await loadModernMcpSdk();
          modern = sdk.serveStdio(() => modernMcpServer(sdk, store), {
            transport: modernTransport, legacy: 'reject', maxSubscriptions: 0,
          });
        }
        modernTransport.onmessage?.(message);
        continue;
      }
      response = await rpc(message, store, releaseRegistry, connection, clientState);
    }
    catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }; }
    if (response) process.stdout.write(JSON.stringify(response) + '\n');
  }
  await modern?.close();
  await Promise.allSettled([
    closeTracking(await trackingByStore.get(store)),
    flushCodexSessionTracking(store.directory),
    flushHostSessionTracking(store.directory),
  ]);
}
