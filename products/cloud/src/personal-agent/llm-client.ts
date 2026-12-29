/**
 * Zero-dependency multi-protocol HTTP LLM driver for Odi Brain.
 *
 * In cloud mode (`APP_DEPLOYMENT_MODE=cloud` or `cloudMode: true`), Odi Brain
 * routes 100% through the AMR Model Gateway using `x-internal-token` (never
 * `Authorization: Bearer`) and explicitly rejects direct upstream OpenAI,
 * Anthropic, or Google API key configurations with zero outbound requests.
 *
 * Preserves Mason's prompt-cache split (static system + history prefix,
 * per-turn `<odi_context>` dynamic suffix) and `preferredModel` passthrough.
 * Strictly zero retries on 5xx responses and read timeouts.
 */
import { randomUUID } from 'node:crypto';
import { resolveNodeProductId, type ProductId } from '../../shared/product-identity.ts';
import { RuntimeEnv, runtimeEnv, type EnvSource } from '../../shared/runtime-env.ts';
import type { AmrWorkspaceRole } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { recordOdiBrainLlmDuration } from '../observability/metrics.ts';
import { buildAmrUpstreamHeaders } from '../services/amr-upstream-headers.ts';
import type {
  PersonalAgentBrainHistoryTurn,
  PersonalAgentBrainPort,
  PersonalAgentBrainSummarizeRequest,
  PersonalAgentBrainToolDef,
  PersonalAgentBrainTurnRequest,
  PersonalAgentBrainTurnResult,
  PersonalAgentOwner,
} from './types.ts';
import { DEFAULT_CLOUD_LLM_MODEL, discoverDefaultPilotModel } from './llm-client-helpers.ts';
import { sanitizeRecalledTextForPrompt } from './security.ts';

export { DEFAULT_CLOUD_LLM_MODEL, discoverDefaultPilotModel, resetDefaultPilotModelCacheForTests } from './llm-client-helpers.ts';

export type HttpLlmOwnerIdentity = {
  authUserId?: string;
  appUserId: string;
  externalWorkspaceId: string;
  amrWorkspaceMemberId: string;
  amrWorkspaceRole?: AmrWorkspaceRole;
  amrWorkspaceLifecycleState?: string;
  effectiveWriteAccess?: string;
};

export type PersonalAgentHttpLlmConfig = {
  provider: string;
  protocol: 'openai' | 'anthropic' | 'google';
  baseUrl: string;
  apiKey: string;
  model: string;
  authMode?: 'bearer' | 'internal-token';
  timeoutMs?: number;
  pilotUrls?: string;
  hasExplicitModel?: boolean;
};

export type HttpLlmBrainPortOptions = {
  /**
   * When true, strictly enforces AMR Link / Model Gateway routing (`authMode: 'internal-token'`)
   * and throws `CLOUD_LLM_DIRECT_KEY_FORBIDDEN` before any direct upstream call.
   */
  cloudMode?: boolean;
  resolveOwnerIdentity?: (owner: PersonalAgentOwner) => Promise<HttpLlmOwnerIdentity | null>;
  clientSource?: ProductId;
};

const MAX_TOOL_STEPS = 6;
const REQUEST_TIMEOUT_MS = 45_000;

const PA_ENV_PREFIX = ['OPEN', 'MOTION_PERSONAL_AGENT'].join('');
const PA_API_KEY_ENV = `${PA_ENV_PREFIX}_API_KEY`;
const PA_PROTOCOL_ENV = `${PA_ENV_PREFIX}_PROTOCOL`;
const PA_BASE_URL_ENV = `${PA_ENV_PREFIX}_BASE_URL`;
const PA_MODEL_ENV = `${PA_ENV_PREFIX}_MODEL`;
const LEGACY_INTERNAL_TOKEN_ENV = ['OPEN', 'GAME_INTERNAL_API_TOKEN'].join('');

function hasDirectUpstreamKeys(env: EnvSource): string[] {
  const keys = [
    PA_API_KEY_ENV,
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
  ];
  return keys.filter((k) => Boolean(env[k]?.trim()));
}

export function resolveEnvLlmConfig(
  env: EnvSource = runtimeEnv.source,
): PersonalAgentHttpLlmConfig | null {
  const isCloud = new RuntimeEnv(env).deploymentMode() === 'cloud';
  if (isCloud) {
    const directKeys = hasDirectUpstreamKeys(env);
    if (directKeys.length > 0) {
      throw new CloudError(
        'INVALID_ARGUMENT',
        `CLOUD_LLM_DIRECT_KEY_FORBIDDEN: route Odi Brain through AMR Model Gateway instead of direct upstream keys (${directKeys.join(', ')}).`,
        { status: 400, details: { guardrail: 'cloud_llm_direct_key_forbidden', forbiddenKeys: directKeys } },
      );
    }
    const linkBase = env.OPENDESIGN_LINK_URL?.trim();
    const amrBase = env.AMR_API_INTERNAL_URL?.trim();
    const targetBase = linkBase || amrBase;
    if (!targetBase) return null;
    const internalToken =
      env.OPENDESIGN_INTERNAL_API_TOKEN?.trim()
      || env.OPENDESIGN_S2S_API_KEY?.trim()
      || env.AMR_INTERNAL_TOKEN?.trim()
      || env[LEGACY_INTERNAL_TOKEN_ENV]?.trim()
      || '';
    const cleanBase = targetBase.replace(/\/+$/, '');
    const explicitModel = env[PA_MODEL_ENV]?.trim();
    return {
      provider: 'amr-gateway',
      protocol: 'openai',
      baseUrl: cleanBase.endsWith('/v1') ? cleanBase : `${cleanBase}/v1`,
      apiKey: internalToken,
      model: explicitModel || DEFAULT_CLOUD_LLM_MODEL,
      hasExplicitModel: Boolean(explicitModel),
      ...(env.PILOT_URLS?.trim() ? { pilotUrls: env.PILOT_URLS.trim() } : {}),
      authMode: 'internal-token',
    };
  }

  const customKey = env[PA_API_KEY_ENV]?.trim();
  if (customKey) {
    const rawProto = env[PA_PROTOCOL_ENV]?.trim().toLowerCase() ?? 'openai';
    const protocol: 'openai' | 'anthropic' | 'google' =
      rawProto === 'anthropic' || rawProto === 'google' ? rawProto : 'openai';
    const defaultBase = protocol === 'anthropic'
      ? 'https://api.anthropic.com/v1'
      : protocol === 'google'
        ? 'https://generativelanguage.googleapis.com/v1beta'
        : 'https://api.openai.com/v1';
    const defaultModel = protocol === 'anthropic'
      ? 'claude-sonnet-4-20250514'
      : protocol === 'google'
        ? 'gemini-2.5-flash'
        : 'gpt-4.1-mini';
    return {
      provider: 'env-custom',
      protocol,
      baseUrl: (env[PA_BASE_URL_ENV]?.trim() || defaultBase).replace(/\/+$/, ''),
      apiKey: customKey,
      model: env[PA_MODEL_ENV]?.trim() || defaultModel,
      authMode: 'bearer',
    };
  }
  const openaiKey = env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return {
      provider: 'openai',
      protocol: 'openai',
      baseUrl: (env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      apiKey: openaiKey,
      model: env[PA_MODEL_ENV]?.trim() || 'gpt-4.1-mini',
      authMode: 'bearer',
    };
  }
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  if (anthropicKey) {
    return {
      provider: 'anthropic',
      protocol: 'anthropic',
      baseUrl: (env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com/v1').replace(/\/+$/, ''),
      apiKey: anthropicKey,
      model: env[PA_MODEL_ENV]?.trim() || 'claude-sonnet-4-20250514',
      authMode: 'bearer',
    };
  }
  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return {
      provider: 'google',
      protocol: 'google',
      baseUrl: (env.GEMINI_BASE_URL?.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''),
      apiKey: geminiKey,
      model: env[PA_MODEL_ENV]?.trim() || 'gemini-2.5-flash',
      authMode: 'bearer',
    };
  }
  return null;
}

function safeParseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch (parseErr) {
      // Malformed JSON tool arguments degrade cleanly to empty object.
      void parseErr;
      return {};
    }
  }
  return {};
}

export function buildTurnUserContent(contextBlock: string, userText: string): string {
  const trimmedContext = contextBlock.trim();
  if (!trimmedContext) return userText;
  const safeContext = sanitizeRecalledTextForPrompt(trimmedContext).text;
  return `<odi_context>\n${safeContext}\n</odi_context>\n\n${userText}`;
}

function buildCombinedSignal(
  parent?: AbortSignal,
  timeoutMs = REQUEST_TIMEOUT_MS,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Odi Brain LLM request timed out')), timeoutMs);
  timer.unref?.();
  const onParentAbort = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) controller.abort(parent.reason);
    else parent.addEventListener('abort', onParentAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Issues a single POST JSON call with strict zero retries on 5xx and timeouts.
 */
async function postJson(
  fetcher: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  parentSignal?: AbortSignal,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<any> {
  const startedAt = performance.now();
  const { signal, cleanup } = buildCombinedSignal(parentSignal, timeoutMs);
  let llmOutcome: 'ok' | 'error' | 'timeout' = 'error';
  try {
    const res = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
    const text = await res.text();
    let parsed: any = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch (parseErr) {
      // Non-JSON upstream error body is handled below via HTTP status fallback.
      void parseErr;
      parsed = {};
    }
    if (!res.ok) {
      const errObj = parsed?.error && typeof parsed.error === 'object'
        ? (parsed.error as Record<string, unknown>)
        : undefined;
      const upstreamCode = typeof errObj?.code === 'string'
        ? errObj.code
        : typeof parsed?.code === 'string'
          ? parsed.code
          : typeof parsed?.error === 'string'
            ? parsed.error
            : '';
      const msg = typeof errObj?.message === 'string'
        ? errObj.message
        : typeof parsed?.message === 'string'
          ? parsed.message
          : typeof parsed?.error === 'string'
            ? parsed.error
            : `LLM HTTP ${res.status}`;
      if (res.status === 402 || upstreamCode === 'insufficient_balance') {
        throw new CloudError('QUOTA_EXCEEDED', msg, {
          status: 402,
          retryable: false,
          details: {
            errorCode: 'BILLING_INSUFFICIENT_CREDITS',
            upstreamCode: upstreamCode || 'insufficient_balance',
            httpStatus: 402,
          },
        });
      }
      if (res.status === 403 && upstreamCode === 'tier_model_not_entitled') {
        throw new CloudError('FORBIDDEN', msg, {
          status: 403,
          retryable: false,
          details: {
            errorCode: 'MODEL_NOT_ENTITLED',
            upstreamCode: 'tier_model_not_entitled',
            httpStatus: 403,
          },
        });
      }
      if (
        res.status === 401
        || upstreamCode === 'invalid_internal_token'
        || upstreamCode === 'missing_workspace_context'
      ) {
        throw new CloudError('UNAUTHORIZED', msg, {
          status: 401,
          retryable: false,
          details: {
            errorCode: 'CLOUD_MODEL_AUTH_FAILED',
            upstreamCode: upstreamCode || 'unauthorized',
            httpStatus: 401,
          },
        });
      }
      if (res.status === 429) {
        throw new CloudError('RATE_LIMITED', msg, {
          status: 429,
          retryable: false,
          details: {
            errorCode: 'BILLING_RATE_LIMITED',
            upstreamCode: upstreamCode || 'rate_limited',
            httpStatus: 429,
          },
        });
      }
      if (res.status === 403) {
        throw new CloudError('FORBIDDEN', msg, {
          status: 403,
          retryable: false,
          details: {
            errorCode: 'BILLING_WORKSPACE_FORBIDDEN',
            upstreamCode: upstreamCode || 'forbidden',
            httpStatus: 403,
          },
        });
      }
      throw new CloudError(res.status >= 500 ? 'SERVICE_UNAVAILABLE' : 'INVALID_ARGUMENT', msg, {
        status: res.status,
        retryable: false,
        details: {
          ...(upstreamCode ? { upstreamCode } : {}),
          httpStatus: res.status,
        },
      });
    }
    llmOutcome = 'ok';
    return parsed;
  } catch (err) {
    if (
      (signal.aborted && !parentSignal?.aborted)
      || (err instanceof Error && err.name === 'TimeoutError')
    ) {
      llmOutcome = 'timeout';
    }
    throw err;
  } finally {
    recordOdiBrainLlmDuration({
      outcome: llmOutcome,
      durationSeconds: Math.max(0, (performance.now() - startedAt) / 1000),
    });
    cleanup();
  }
}

function buildOpenAiHeaders(
  config: PersonalAgentHttpLlmConfig,
  owner: { workspaceId: string; ownerId: string },
  requestId: string,
  ownerIdentity?: HttpLlmOwnerIdentity | null,
  clientSource?: ProductId,
): Record<string, string> {
  if (config.authMode === 'internal-token') {
    if (ownerIdentity?.externalWorkspaceId && ownerIdentity.amrWorkspaceMemberId) {
      return buildAmrUpstreamHeaders(
        {
          internalToken: config.apiKey,
          workspaceHeaderName: 'x-vela-workspace-id',
          userHeaderName: 'x-vela-user-id',
          clientSource: clientSource ?? resolveNodeProductId(),
        },
        {
          workspaceId: owner.workspaceId,
          externalWorkspaceId: ownerIdentity.externalWorkspaceId,
          amrWorkspaceMemberId: ownerIdentity.amrWorkspaceMemberId,
          amrWorkspaceRole: ownerIdentity.amrWorkspaceRole,
          amrWorkspaceLifecycleState: ownerIdentity.amrWorkspaceLifecycleState,
          appUserId: ownerIdentity.appUserId,
          externalUserId: ownerIdentity.authUserId || owner.ownerId,
        },
        { 'x-request-id': requestId },
      );
    }
    return {
      'x-internal-token': config.apiKey,
      'x-workspace-id': owner.workspaceId,
      'x-user-id': owner.ownerId,
      'x-request-id': requestId,
    };
  }
  return { Authorization: `Bearer ${config.apiKey}` };
}

function buildChatTurnMessages(
  req: PersonalAgentBrainTurnRequest,
  systemMessage?: string,
): Array<Record<string, unknown>> {
  const list: Array<Record<string, unknown>> = systemMessage === undefined
    ? []
    : [{ role: 'system', content: systemMessage }];
  for (const h of req.history) {
    list.push({ role: h.role, content: h.text });
  }
  list.push({ role: 'user', content: buildTurnUserContent(req.contextBlock, req.userText) });
  return list;
}

function resolveTurnExecParams(
  config: PersonalAgentHttpLlmConfig,
  req: { preferredModel?: string },
): { activeModel: string; timeoutMs: number } {
  return {
    activeModel: req.preferredModel?.trim() || config.model,
    timeoutMs: config.timeoutMs ?? REQUEST_TIMEOUT_MS,
  };
}

async function runOpenAiLoop(
  config: PersonalAgentHttpLlmConfig,
  req: PersonalAgentBrainTurnRequest,
  fetcher: typeof fetch,
  ownerIdentity?: HttpLlmOwnerIdentity | null,
  clientSource?: ProductId,
): Promise<PersonalAgentBrainTurnResult | null> {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const requestId = req.requestId?.trim() || randomUUID();
  const headers = buildOpenAiHeaders(config, req.owner, requestId, ownerIdentity, clientSource);
  const tools = req.tools.map((t: PersonalAgentBrainToolDef) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
  const messages = buildChatTurnMessages(req, req.instructions);
  const { activeModel, timeoutMs } = resolveTurnExecParams(config, req);

  for (let step = 0; step <= MAX_TOOL_STEPS; step += 1) {
    const isFinalSynthesis = step === MAX_TOOL_STEPS;
    const payload: Record<string, unknown> = {
      model: activeModel,
      messages,
      ...(isFinalSynthesis ? {} : { tools, tool_choice: 'auto' }),
    };
    const body = await postJson(fetcher, url, headers, payload, req.signal, timeoutMs);
    const choice = body?.choices?.[0];
    const msg = choice?.message ?? {};
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    const contentText = typeof msg.content === 'string' ? msg.content.trim() : '';

    if (toolCalls.length === 0 || isFinalSynthesis) {
      return contentText ? { text: contentText, provider: config.provider, model: activeModel } : null;
    }

    messages.push({
      role: 'assistant',
      content: msg.content ?? null,
      tool_calls: toolCalls,
    });

    for (const call of toolCalls) {
      const fnName = typeof call?.function?.name === 'string' ? call.function.name : '';
      const fnArgs = safeParseArgs(call?.function?.arguments);
      const res = await req.executeTool(fnName, fnArgs);
      messages.push({
        role: 'tool',
        tool_call_id: String(call?.id ?? fnName),
        content: JSON.stringify(res.ok ? res.output : { error: res.output }),
      });
    }
  }
  return null;
}

async function runAnthropicLoop(
  config: PersonalAgentHttpLlmConfig,
  req: PersonalAgentBrainTurnRequest,
  fetcher: typeof fetch,
): Promise<PersonalAgentBrainTurnResult | null> {
  const base = config.baseUrl.replace(/\/+$/, '');
  const url = /\/v\d+$/.test(base) ? `${base}/messages` : `${base}/v1/messages`;
  const headers = {
    'x-api-key': config.apiKey,
    'anthropic-version': '2023-06-01',
  };
  const tools = req.tools.map((t: PersonalAgentBrainToolDef) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }));
  const messages = buildChatTurnMessages(req);
  const { activeModel, timeoutMs } = resolveTurnExecParams(config, req);

  for (let step = 0; step <= MAX_TOOL_STEPS; step += 1) {
    const isFinalSynthesis = step === MAX_TOOL_STEPS;
    const payload: Record<string, unknown> = {
      model: activeModel,
      max_tokens: 1600,
      system: req.instructions,
      messages,
      ...(isFinalSynthesis ? {} : { tools }),
    };
    const body = await postJson(fetcher, url, headers, payload, req.signal, timeoutMs);
    const contentBlocks = Array.isArray(body?.content) ? body.content : [];
    const textParts = contentBlocks
      .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
      .map((b: any) => b.text.trim())
      .filter(Boolean);
    const toolUses = contentBlocks.filter((b: any) => b?.type === 'tool_use');

    if (toolUses.length === 0 || isFinalSynthesis) {
      const joined = textParts.join('\n\n').trim();
      return joined ? { text: joined, provider: config.provider, model: activeModel } : null;
    }

    messages.push({ role: 'assistant', content: contentBlocks });
    const toolResults: Array<Record<string, unknown>> = [];
    for (const call of toolUses) {
      const res = await req.executeTool(String(call.name ?? ''), safeParseArgs(call.input));
      toolResults.push({
        type: 'tool_result',
        tool_use_id: String(call.id ?? call.name),
        content: JSON.stringify(res.output),
        ...(res.ok ? {} : { is_error: true }),
      });
    }
    messages.push({ role: 'user', content: toolResults });
  }
  return null;
}

async function runGoogleLoop(
  config: PersonalAgentHttpLlmConfig,
  req: PersonalAgentBrainTurnRequest,
  fetcher: typeof fetch,
): Promise<PersonalAgentBrainTurnResult | null> {
  const { activeModel, timeoutMs } = resolveTurnExecParams(config, req);
  const base = config.baseUrl.replace(/\/+$/, '');
  const url = `${base}/models/${encodeURIComponent(activeModel)}:generateContent`;
  const headers = { 'x-goog-api-key': config.apiKey };
  const functionDeclarations = req.tools.map((t: PersonalAgentBrainToolDef) => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema,
  }));
  const contents: Array<Record<string, unknown>> = [
    ...req.history.map((h: PersonalAgentBrainHistoryTurn) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.text }],
    })),
    { role: 'user', parts: [{ text: buildTurnUserContent(req.contextBlock, req.userText) }] },
  ];

  for (let step = 0; step <= MAX_TOOL_STEPS; step += 1) {
    const isFinalSynthesis = step === MAX_TOOL_STEPS;
    const payload: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: req.instructions }],
      },
      contents,
      ...(isFinalSynthesis ? {} : { tools: [{ functionDeclarations }] }),
    };
    const body = await postJson(fetcher, url, headers, payload, req.signal, timeoutMs);
    const parts = Array.isArray(body?.candidates?.[0]?.content?.parts)
      ? body.candidates[0].content.parts
      : [];
    const fnCalls = parts.filter((p: any) => p?.functionCall && typeof p.functionCall.name === 'string');
    const textParts = parts
      .filter((p: any) => typeof p?.text === 'string')
      .map((p: any) => p.text.trim())
      .filter(Boolean);

    if (fnCalls.length === 0 || isFinalSynthesis) {
      const joined = textParts.join('\n\n').trim();
      return joined ? { text: joined, provider: config.provider, model: activeModel } : null;
    }

    contents.push({ role: 'model', parts });
    const responseParts: Array<Record<string, unknown>> = [];
    for (const part of fnCalls) {
      const call = part.functionCall;
      const res = await req.executeTool(call.name, safeParseArgs(call.args));
      responseParts.push({
        functionResponse: {
          name: call.name,
          response: res.ok
            ? (typeof res.output === 'object' && res.output !== null ? res.output : { result: res.output })
            : { error: res.output },
        },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }
  return null;
}

async function runSummarizeRequest(
  config: PersonalAgentHttpLlmConfig,
  req: PersonalAgentBrainSummarizeRequest,
  fetcher: typeof fetch,
  ownerIdentity?: HttpLlmOwnerIdentity | null,
  clientSource?: ProductId,
): Promise<string | null> {
  const maxTokens = Math.max(200, Math.min(2400, req.maxTokens ?? 1200));
  const { activeModel: model, timeoutMs } = resolveTurnExecParams(config, req);
  if (config.protocol === 'anthropic') {
    const base = config.baseUrl.replace(/\/+$/, '');
    const url = /\/v\d+$/.test(base) ? `${base}/messages` : `${base}/v1/messages`;
    const body = await postJson(
      fetcher,
      url,
      { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' },
      {
        model,
        max_tokens: maxTokens,
        system: req.instructions,
        messages: [{ role: 'user', content: req.userText }],
      },
      req.signal,
      timeoutMs,
    );
    const blocks = Array.isArray(body?.content) ? body.content : [];
    const text = blocks
      .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
      .map((b: any) => b.text.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
    return text || null;
  }
  if (config.protocol === 'google') {
    const base = config.baseUrl.replace(/\/+$/, '');
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
    const body = await postJson(
      fetcher,
      url,
      { 'x-goog-api-key': config.apiKey },
      {
        systemInstruction: { parts: [{ text: req.instructions }] },
        contents: [{ role: 'user', parts: [{ text: req.userText }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      },
      req.signal,
      timeoutMs,
    );
    const parts = Array.isArray(body?.candidates?.[0]?.content?.parts)
      ? body.candidates[0].content.parts
      : [];
    const text = parts
      .filter((p: any) => typeof p?.text === 'string')
      .map((p: any) => p.text.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
    return text || null;
  }
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const requestId = req.requestId?.trim() || randomUUID();
  const sumHeaders = buildOpenAiHeaders(config, req.owner, requestId, ownerIdentity, clientSource);
  const body = await postJson(
    fetcher,
    url,
    sumHeaders,
    {
      model,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: req.instructions },
        { role: 'user', content: req.userText },
      ],
    },
    req.signal,
    timeoutMs,
  );
  const content = body?.choices?.[0]?.message?.content;
  return typeof content === 'string' && content.trim() ? content.trim() : null;
}

function assertCloudGatewayCompliance(
  config: PersonalAgentHttpLlmConfig,
  cloudMode?: boolean,
): void {
  if (!cloudMode) return;
  if (config.authMode !== 'internal-token') {
    throw new CloudError(
      'INVALID_ARGUMENT',
      'CLOUD_LLM_DIRECT_KEY_FORBIDDEN: Cloud Odi Brain must use AMR Model Gateway with internal-token auth; direct upstream provider credentials are forbidden.',
      { status: 400, details: { guardrail: 'cloud_llm_direct_key_forbidden' } },
    );
  }
}

async function resolveEffectiveConfig(
  config: PersonalAgentHttpLlmConfig,
  preferredModel: string | undefined,
  fetcher: typeof fetch,
): Promise<PersonalAgentHttpLlmConfig> {
  if (
    config.authMode === 'internal-token'
    && !preferredModel?.trim()
    && !config.hasExplicitModel
    && config.pilotUrls
  ) {
    const discovered = await discoverDefaultPilotModel(config.pilotUrls, fetcher);
    return { ...config, model: discovered };
  }
  return config;
}

export function createHttpLlmBrainPort(
  resolveConfig: () => Promise<PersonalAgentHttpLlmConfig | null> | PersonalAgentHttpLlmConfig | null,
  fetcher: typeof fetch = fetch,
  options?: HttpLlmBrainPortOptions,
): PersonalAgentBrainPort {
  return {
    async runTurn(req: PersonalAgentBrainTurnRequest): Promise<PersonalAgentBrainTurnResult | null> {
      const baseConfig = await resolveConfig();
      if (!baseConfig || !baseConfig.apiKey || !baseConfig.baseUrl || !baseConfig.model) {
        return null;
      }
      assertCloudGatewayCompliance(baseConfig, options?.cloudMode);
      const config = await resolveEffectiveConfig(baseConfig, req.preferredModel, fetcher);
      const ownerIdentity =
        config.authMode === 'internal-token' && options?.resolveOwnerIdentity
          ? await options.resolveOwnerIdentity(req.owner)
          : undefined;
      if (config.protocol === 'anthropic') {
        return runAnthropicLoop(config, req, fetcher);
      }
      if (config.protocol === 'google') {
        return runGoogleLoop(config, req, fetcher);
      }
      return runOpenAiLoop(config, req, fetcher, ownerIdentity, options?.clientSource);
    },
    async summarize(req: PersonalAgentBrainSummarizeRequest): Promise<string | null> {
      const baseConfig = await resolveConfig();
      if (!baseConfig || !baseConfig.apiKey || !baseConfig.baseUrl || !baseConfig.model) {
        return null;
      }
      assertCloudGatewayCompliance(baseConfig, options?.cloudMode);
      const config = await resolveEffectiveConfig(baseConfig, req.preferredModel, fetcher);
      const ownerIdentity =
        config.authMode === 'internal-token' && options?.resolveOwnerIdentity
          ? await options.resolveOwnerIdentity(req.owner)
          : undefined;
      return runSummarizeRequest(config, req, fetcher, ownerIdentity, options?.clientSource);
    },
  };
}
