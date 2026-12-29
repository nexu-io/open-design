import { amrHeaders } from '../providers/amr-request.ts';
import { activeCharge } from './charge.ts';
import { mayUseCredits } from '../../../../packages/opentv-shared/agent-action.ts';
import { agentProviderModelId } from '../../../../packages/opentv-shared/agent-model-id.ts';
import path from 'node:path';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import {
  createAgentSession, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager,
  type ResourceLoader, type ToolDefinition, type ToolCallEvent,
} from '@earendil-works/pi-coding-agent';
import { applyOpenCodeSession } from '../providers/compatible.ts';
import { appendTextPath } from '../providers/text-url.ts';
import { LinkError } from '../providers/link.ts';
import { readErrorBody } from '../providers/error-body.ts';
import { buildOpenDesignWorkspaceHeaders, WorkspaceUnavailableError } from '../providers/opendesign.ts';
import { safeRechargeUrl } from '../../../../packages/opentv-shared/link-billing.ts';
import type { AgentMessage, AgentSession, AgentToolCall } from '../../../../packages/opentv-shared/types.ts';
import { emitEvent } from '../events.ts';
import { resolveOpenTvHome } from '../mcp/runtime-state.ts';
import { OPENTV_MCP_RESOURCES, OPENTV_MCP_TOOL_MAP, type McpDeps } from '../mcp/tools.ts';
import type { OpenTvAgentTool, OpenTvToolContext } from './pi-contract.ts';
import { AgentTurnError } from './turn-error.ts';
import { TurnSummary } from './turn-summary.ts';
import { selectAgentModel } from './pi-models.ts';
import { requiresConfirmation } from './turn-policy.ts';
import type { ProviderAdapterCallbacks } from './adapters.ts';
import { classifyAgentTool, normalizeOpenTvToolName } from '../../../../packages/opentv-shared/agent-utils.ts';
import { createOpenTvAgentTools } from './pi-tools.ts';

interface PiTurn {
  authorizeText: (route: import('./text-target.ts').TextRoute) => Promise<void>;
  session: AgentSession;
  assistantMsg: AgentMessage;
  prompt: string;
  prior: AgentMessage[];
  callbacks: ProviderAdapterCallbacks;
  extraTools: OpenTvAgentTool[];
  deps: McpDeps;
  cwd: string;
  systemPrompt: string;
  requested: string;
  context: OpenTvToolContext & { signal: AbortSignal };
}

const planTools = new Set([
  'opentv_update_plan', 'opentv_get_project_snapshot', 'opentv_read_canvas_file', 'opentv_list_project_files',
  'opentv_doctor', 'opentv_list_canvases', 'opentv_get_canvas', 'opentv_get_node',
  'opentv_list_models', 'opentv_list_assets', 'opentv_inspect_media', 'opentv_list_templates',
  'opentv_get_job', 'opentv_list_jobs', 'opentv_read_tool_result', 'opentv_local_h3_status',
  'opentv_interactive_list', 'opentv_interactive_get', 'opentv_interactive_validate',
  'opentv_interactive_simulate',
]);
const blockedCanvasTools = new Set([
  'opentv_run_node', 'opentv_run_workflow', 'opentv_stitch_video', 'opentv_cancel_job',
  'opentv_export_project', 'opentv_build_3d_sculta', 'opentv_render_3d_views', 'opentv_extract_entities',
  'opentv_interactive_export',
]);

function modeAllows(mode: OpenTvToolContext['mode'], name: string, input?: Record<string, unknown>): boolean {
  if (mode === 'plan') return planTools.has(name);
  if (mode === 'canvas-only') {
    // Stage edits are allowed, but building a scene from a preset runs Sculta.
    if (name === 'opentv_stage_update' && input?.presetId && !input.glbRelativePath) return false;
    return !blockedCanvasTools.has(name);
  }
  return mode === 'auto';
}

// A closed resource set. Never ask the default loader to scan the user's home or the project.
function resources(prompt: string, tools: OpenTvAgentTool[], ctx: OpenTvToolContext): ResourceLoader {
  const path = '<inline:opentv>';
  let declined = false;
  const deny = (reason = ctx.blockMessage?.()) => {
    declined = true;
    return { block: true, terminate: true, reason: reason ?? 'Could not verify approval. The action did not run.' };
  };
  const beforeTool = async (raw: unknown) => {
    if (declined) return deny();
    const { toolCallId, toolName, input: supplied } = raw as ToolCallEvent;
    const input: Record<string, unknown> = supplied;
    const tool = tools.find((item) => item.name === toolName);
    if (!tool || !modeAllows(ctx.mode, toolName, input) || ctx.signal?.aborted) {
      return { block: true, reason: 'Unavailable tool' };
    }
    if (toolName === 'opentv_run_workflow') {
      const issue = ctx.workflowIssue?.(input);
      if (typeof issue === 'object') return { block: true, reason: issue.retry };
      if (issue) return deny(issue);
    }
    if (tool.prepare && !await tool.prepare(input, ctx, toolCallId)) return deny();
    if (!tool.needsConfirm || (!ctx.askBeforeExecution && !requiresConfirmation(toolName, input))) return;
    const explicit = !!ctx.authorized?.(toolName, input);
    const paid = mayUseCredits(toolName);
    if (!paid && explicit) return;
    const title = OPENTV_MCP_TOOL_MAP.get(toolName)?.title ?? toolName;
    const approved = await ctx.confirm({
      toolName, title,
      ...(paid && { charge: { args: input, callId: toolCallId, explicit } }),
      detail: toolName === 'opentv_run_workflow'
        ? JSON.stringify({ all: input.all, nodeIds: input.nodeIds })
        : (typeof input.nodeId === 'string' ? 'Node ' + input.nodeId.slice(0, 80) + ' · ' : '') +
          (Array.isArray(input.nodeIds) ? input.nodeIds.length + ' nodes · ' : '') + tool.description,
    });
    if (!approved) return deny();
  };
  const extensions: ReturnType<ResourceLoader['getExtensions']> = {
    runtime: createExtensionRuntime(), errors: [],
    extensions: [{
      path, resolvedPath: path,
      sourceInfo: { path, source: 'inline', scope: 'temporary', origin: 'top-level' },
      tools: new Map(), messageRenderers: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map(),
      handlers: new Map([['tool_call', [beforeTool]]]),
    }],
  };
  return {
    getExtensions: () => extensions,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => prompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources() {},
    async reload() {},
  };
}

function customTool(tool: OpenTvAgentTool, { context, deps }: PiTurn): ToolDefinition {
  return {
    name: tool.name, label: tool.name, description: tool.description,
    parameters: tool.parameters as ToolDefinition['parameters'],
    executionMode: tool.readOnly ? 'parallel' : 'sequential',
    async execute(callId, args, signal, update) {
      // The adapter owns the project write queue, including writes still draining after abort.
      const combined = signal ? AbortSignal.any([context.signal, signal]) : context.signal;
      combined.throwIfAborted();
      const execute = () => tool.execute(args, { ...context, callId, signal: combined }, (text) => {
        update?.({ content: [{ type: 'text', text }], details: {} });
      });
      const charge = context.takeCharge?.(callId);
      if (mayUseCredits(tool.name) && charge?.tool !== tool.name) throw new Error('Missing charge approval');
      const result = await (charge ? activeCharge.run(charge, execute) : execute());
      if (result.canvasChanged) {
        const { projectId, canvasId } = context;
        const canvas = await deps.projectStore.getCanvas(projectId, canvasId);
        emitEvent({ type: 'canvas:updated', projectId, canvasId: canvas.id, payload: { canvas } });
      }
      if (result.isError) {
        throw new Error(result.content.find((item) => item.type === 'text')?.text || 'Tool failed');
      }
      return { content: result.content, details: {} };
    },
  };
}

function history(turn: PiTurn, provider: string, model: string) {
  // The host owns the current prompt and creates no placeholder on disk.
  const manager = SessionManager.inMemory(turn.cwd);
  for (const msg of turn.prior) {
    const parsed = Date.parse(msg.createdAt);
    const timestamp = Number.isFinite(parsed) ? parsed : Date.now();
    if (msg.role === 'user') {
      manager.appendMessage({ role: 'user', content: msg.content, timestamp });
    } else if (msg.role === 'assistant' && (msg.content || msg.toolCalls?.length)) {
      const text = msg.content || '[Tool calls only]';
      manager.appendMessage({
        role: 'assistant', content: [{ type: 'text', text }], timestamp,
        api: 'openai-completions', provider, model: msg.modelId || model, stopReason: 'stop',
        usage: {
          input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
    }
  }
  return manager;
}

async function responseError(response: Response, account: boolean): Promise<AgentTurnError> {
  if (!account) return new AgentTurnError('model_unavailable', 'Provider request failed (HTTP ' + response.status + ').');
  const body = await readErrorBody(response.clone());
  const error = new LinkError(response.status, body);
  if (error.billing) {
    const details = (body as { error?: { details?: { reset_at?: unknown; recharge_url?: unknown } } } | null)?.error?.details;
    const reset = details?.reset_at;
    return new AgentTurnError(error.billing.code, error.message, {
      resetAt: typeof reset === 'number' && Number.isFinite(reset) ? reset : error.billing.resetAt,
      rechargeUrl: safeRechargeUrl(details?.recharge_url, '') || undefined,
    });
  }
  if (response.status === 401) return new AgentTurnError('not_signed_in', error.message);
  if (response.status === 429 || response.status === 503) {
    return new AgentTurnError('rate_limited', error.message);
  }
  return Object.assign(new AgentTurnError('model_unavailable', 'Model request failed (HTTP ' + response.status + ').'),
    { policyCategory: error.policyCategory });
}

function summary(result: { content?: Array<{ type: string; text?: string }> }, maxLen = 400): string {
  return result?.content?.filter((part) => part.type === 'text').map((part) => part.text).join('\n').slice(0, maxLen) ?? '';
}

export async function runPiTurn(turn: PiTurn): Promise<void> {
  try {
    await executeTurn(turn);
  } catch (error) {
    // Provider exceptions may contain request data. Only expose our own bounded errors.
    if (error instanceof AgentTurnError) throw error;
    if (turn.context.signal.aborted) throw new AgentTurnError('aborted', 'Aborted.');
    throw new AgentTurnError('model_unavailable', 'Cannot complete the model request.');
  }
}

async function executeTurn(turn: PiTurn): Promise<void> {
  const { context, deps, assistantMsg, session, cwd } = turn;
  const progress = new TurnSummary();
  const toolContext = { ...context, recordResult: progress.record.bind(progress) };
  const { signal, projectId, canvasId } = context;
  const sessionId = session.id;
  const messageId = assistantMsg.id;
  const fields = { projectId, sessionId, canvasId };
  signal.throwIfAborted();
  const { source, model: info } = await selectAgentModel(deps.providers, turn.requested, signal);
  const [baseUrl, key] = await Promise.all([source.baseUrl(), source.apiKey()]);
  signal.throwIfAborted();
  if (!baseUrl || key === undefined) throw new AgentTurnError('not_signed_in', 'Authentication required.');
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsPath: null, allowModelNetwork: false,
    refreshOnCreate: false, signal,
  });
  const workspaceId = await source.workspaceId?.();
  runtime.registerProvider(source.id, {
    baseUrl, api: 'openai-completions', authHeader: Boolean(key),
    headers: buildOpenDesignWorkspaceHeaders(workspaceId),
    models: [{
      id: info.id, name: info.name, reasoning: info.reasoning, input: info.input,
      contextWindow: info.contextWindow ?? 32768, maxTokens: info.maxTokens ?? 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { supportsStore: false, supportsDeveloperRole: false },
    }],
  });
  // The completions SDK requires a non-empty value even for anonymous servers.
  // Strip its synthetic header at the transport boundary below.
  await runtime.setRuntimeApiKey(source.id, key || 'unused');
  const model = runtime.getModel(source.id, info.id);
  if (!model) throw new AgentTurnError('model_unavailable', 'Model unavailable.');
  assistantMsg.modelId = source.providerId ? agentProviderModelId(source.providerId, model.id) : 'opendesign:' + model.id;
  let failure: AgentTurnError | undefined;
  // Pi formats provider errors as text. Capture structured billing fields before that conversion.
  const stream = runtime.streamSimple.bind(runtime);
  runtime.streamSimple = (model, messages, options) => stream(model, messages, {
    ...options,
    async fetch(input, init) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!key) headers.delete('authorization');
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.href !== appendTextPath(new URL(baseUrl), 'chat/completions').href) {
        throw new AgentTurnError('model_unavailable', 'The text endpoint changed.');
      }
      applyOpenCodeSession(url, headers, deps.conversationKey);
      try {
        // Revalidate the recipient and workspace on every tool continuation.
        await turn.authorizeText({ providerId: source.providerId ?? 'opendesign-account', baseUrl, apiKey: key, workspaceId });
        await deps.turn?.checkLogin?.();
        if (source.id === 'opentv-vela') {
          const current = await deps.providers.getAgentLinkProfile('dispatch');
          if (!current || current.runtimeKey !== key || current.workspaceId !== workspaceId) {
            throw new WorkspaceUnavailableError();
          }
        }
      } catch (error) {
        if (!(error instanceof WorkspaceUnavailableError)) throw error;
        failure = new AgentTurnError(error.code, error.message);
        throw failure;
      }
      signal.throwIfAborted();
      if (source.id === 'opentv-vela') {
        for (const [name, value] of Object.entries(amrHeaders(url))) headers.set(name, value);
      }
      const response = await fetch(input, { ...init, headers, redirect: 'error' });
      if (!response.ok) {
        failure = await responseError(response, source.id === 'opentv-vela');
        if (source.id === 'opentv-vela') failure.linkStatus = response.status;
      }
      return response;
    },
  });

  await turn.callbacks.onModelResolved?.(assistantMsg.modelId);
  const tools = [...createOpenTvAgentTools(deps), ...turn.extraTools].filter((tool) => modeAllows(context.mode, tool.name));
  const director = OPENTV_MCP_RESOURCES.find((item) => item.name === 'opentv-director')!;
  const prompt = [turn.systemPrompt,
    'Use the registered opentv_ tool names. Local imports use project assetRelativePath only.',
    await director.read(deps)].filter(Boolean).join('\n\n');
  let updateError: Error | undefined;
  let updates = Promise.resolve();
  const { session: pi } = await createAgentSession({
    cwd, agentDir: path.join(resolveOpenTvHome(), 'pi-agent'), modelRuntime: runtime, model, noTools: 'builtin',
    customTools: tools.map((tool) => customTool(tool, { ...turn, context: toolContext })),
    resourceLoader: resources(prompt, tools, {
      ...context,
      async confirm(request) {
        // Finish tool-start callbacks before publishing the waiting snapshot.
        await updates;
        if (updateError) throw updateError;
        signal.throwIfAborted();
        return context.confirm(request);
      },
    }),
    settingsManager: SettingsManager.inMemory({
      retry: { enabled: false, provider: { maxRetries: 0 } }, compaction: { enabled: false },
    }),
    sessionManager: history(turn, source.id, model.id),
  });
  const abort = () => { void pi.abort(); };
  let settled = false;
  let hasFinalText = false;
  const callbacks = turn.callbacks;
  const reasoningId = messageId + '-reasoning';
  let reasoning = '';
  let needsSeparatorAfterTool = false;
  const report = (fn: () => void | Promise<void>) => {
    updates = updates.then(() => signal.aborted || updateError ? undefined : fn()).catch(error => {
      // Keep the event emitter synchronous, but do not lose persistence errors.
      updateError = error instanceof Error ? error : new Error('Cannot persist turn');
    });
  };
  const unsubscribe = pi.subscribe((event) => {
    if (event.type === 'message_update') {
      const update = event.assistantMessageEvent;
      if (update.type !== 'text_delta' && update.type !== 'thinking_delta') return;
      let emittedDelta = update.delta;
      if (update.type === 'text_delta') {
        if (needsSeparatorAfterTool && emittedDelta) {
          if (!/\s$/.test(assistantMsg.content) && !/^\s/.test(emittedDelta)) {
            emittedDelta = `\n\n${emittedDelta}`;
          }
          needsSeparatorAfterTool = false;
        }
        assistantMsg.content += emittedDelta;
        report(() => callbacks.onMessageDelta(messageId, emittedDelta));
      } else {
        reasoning += update.delta;
        report(() => callbacks.onReasoningDelta(reasoningId, update.delta));
      }
      emitEvent({
        ...fields, type: update.type === 'text_delta' ? 'agent:delta' : 'agent:thinking',
        payload: { projectId, sessionId, messageId, delta: emittedDelta },
      });
    } else if (event.type === 'message_end' && event.message.role === 'assistant') {
      hasFinalText = !event.message.content.some(part => part.type === 'toolCall') &&
        event.message.content.some(part => part.type === 'text' && part.text.trim());
      const { input, output, totalTokens } = event.message.usage;
      report(() => callbacks.onUsageUpdate({ inputTokens: input, outputTokens: output, totalTokens }));
      if (event.message.stopReason === 'error') failure ??= new AgentTurnError('model_unavailable', 'Model request failed.');
    } else if (event.type === 'tool_execution_start' || event.type === 'tool_execution_update' ||
        event.type === 'tool_execution_end') {
      const calls = assistantMsg.toolCalls ??= [];
      let call: AgentToolCall | undefined = calls.find((item) => item.id === event.toolCallId);
      if (!call) {
        call = {
          id: event.toolCallId, name: event.toolName, status: 'running',
          arguments: event.type === 'tool_execution_end' ? {} : event.args,
        };
        calls.push(call);
      }
      let rawOutputPreview: string | undefined;
      if (event.type === 'tool_execution_update') call.resultSummary = summary(event.partialResult);
      if (event.type === 'tool_execution_end') {
        rawOutputPreview = summary(event.result, 2400) || undefined;
        call.status = event.isError ? 'error' : 'completed';
        if (event.isError) {
          call.error = summary(event.result);
          progress.record(call.name, { error: call.error }, call.arguments?.nodeId);
        } else call.resultSummary = summary(event.result);
      }
      const args = call.arguments ?? {};
      const classified = classifyAgentTool(normalizeOpenTvToolName(call.name), args);
      const ev = {
        ...classified,
        callId: call.id,
        tool: call.name,
        startedAt: Date.now(),
        summary: call.error || call.resultSummary || classified.summary,
        ...(rawOutputPreview ? { outputPreview: rawOutputPreview } : {}),
      };
      if (event.type === 'tool_execution_start') {
        if (assistantMsg.content.trim()) needsSeparatorAfterTool = true;
        report(() => callbacks.onStatus('tool', ev.label, call!.name));
        report(() => callbacks.onToolStarted({ ...ev, status: 'running' }));
      } else if (event.type === 'tool_execution_end') {
        report(() => callbacks.onToolFinished({ ...ev, status: event.isError ? 'failed' : 'completed',
          finishedAt: Date.now() }, event.result, args));
      } else report(() => callbacks.onToolUpdated({ ...ev, status: 'running' }));
      emitEvent({ ...fields, type: 'agent:tool', payload: { messageId, toolCall: { ...call } } });
    } else if (event.type === 'agent_settled') {
      settled = true;
    }
  });
  try {
    await pi.bindExtensions({});
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    await pi.prompt(turn.prompt, { expandPromptTemplates: false });
    await pi.waitForIdle();
    await updates;
    if (updateError) throw updateError;
    if (reasoning && !signal.aborted) await callbacks.onReasoningComplete(reasoningId, reasoning);
    signal.throwIfAborted();
    if (failure) throw failure;
    if (!settled) throw new AgentTurnError('model_unavailable', 'Session ended unexpectedly.');
    const text = hasFinalText && assistantMsg.content.trim() ? assistantMsg.content : await progress.fallback(cwd);
    await callbacks.onMessageComplete(messageId, text, 'final_answer');
  } finally {
    signal.removeEventListener('abort', abort);
    unsubscribe();
    pi.dispose();
  }
}
