import { randomUUID } from "node:crypto";
import type {
  ByokTextProtocol,
  LocalAgentMessage,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";
import { truncateRedacted } from "../../redaction/redact.js";
import { httpStreamSse, trimTrailingSlash } from "../http-client.js";
import type { ActiveTurnContext, LocalMcpRelayServer, McpToolSchema } from "../mcp-relay.js";

export interface PiByokProviderConfig {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly apiVersion?: string | undefined;
}

export interface PiByokTurnRequest {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly history: readonly LocalAgentMessage[];
  readonly userPrompt: string;
  readonly systemInstructions?: string | undefined;
  readonly skipCloudMcp?: boolean | undefined;
  readonly provider: PiByokProviderConfig;
  readonly relay: LocalMcpRelayServer;
  readonly signal: AbortSignal;
  readonly onEvent: (event: NormalizedAgentEvent) => void;
}

export interface PiByokTurnResult {
  readonly finalText: string;
  readonly finalReasoning: string;
}

interface PendingToolCall {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
}

interface LlmRoundOutput {
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: readonly PendingToolCall[];
  readonly complete: boolean;
}

interface ChatTurnMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
  readonly toolCallId?: string | undefined;
  readonly toolName?: string | undefined;
  readonly toolCalls?: readonly PendingToolCall[] | undefined;
}

const MAX_TOOL_ROUNDS = 8;

const PI_BYOK_SYSTEM_PROMPT = [
  "You are the built-in Pi Local Agent running directly inside Open Design Desktop.",
  "You call the user's configured BYOK text model directly from the local machine (API keys never touch Open Design cloud).",
  "When the user asks to generate images, videos, or audio and `opendesign_byok_media_generate` is available, prefer calling it so generation runs directly through the user's configured multimodal BYOK provider.",
  "When working with Open Design Game, TV, Motion, or Design Studio projects, use the connected Open Design MCP tools (`opendesign_*`, `openmotion_*`).",
  "Be concise, structured, and cite any generated local file paths or Studio preview URLs clearly.",
].join("\n");

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseToolArgumentsStrict(
  raw: string,
): { readonly ok: true; readonly args: Record<string, unknown> } | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, args: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed)) {
      return { ok: false, error: "Tool arguments must be a JSON object" };
    }
    return { ok: true, args: parsed };
  } catch {
    // fail-closed: never execute tools with empty args when model JSON was truncated or malformed
    return { ok: false, error: "Malformed or truncated JSON tool arguments" };
  }
}

function buildInitialMessages(
  history: readonly LocalAgentMessage[],
  userPrompt: string,
  systemInstructions?: string,
): ChatTurnMessage[] {
  const out: ChatTurnMessage[] = [
    {
      role: "system",
      content: systemInstructions?.trim() || PI_BYOK_SYSTEM_PROMPT,
    },
  ];
  const recent = history.slice(-24);
  for (const msg of recent) {
    if (msg.role === "user" || msg.role === "assistant") {
      if (msg.content.trim().length > 0) {
        out.push({ role: msg.role, content: msg.content });
      }
    }
  }
  out.push({ role: "user", content: userPrompt });
  return out;
}

async function runOpenAiCompatibleRound(
  provider: PiByokProviderConfig,
  messages: readonly ChatTurnMessage[],
  tools: readonly McpToolSchema[],
  turn: ActiveTurnContext,
  signal: AbortSignal,
  onEvent: (event: NormalizedAgentEvent) => void,
): Promise<LlmRoundOutput> {
  const base = trimTrailingSlash(provider.baseUrl);
  const url =
    provider.protocol === "azure"
      ? `${base}/openai/deployments/${encodeURIComponent(provider.model)}/chat/completions?api-version=${encodeURIComponent(provider.apiVersion ?? "2024-10-21")}`
      : `${base}/chat/completions`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (provider.apiKey) {
    if (provider.protocol === "azure") headers["api-key"] = provider.apiKey;
    else headers.authorization = `Bearer ${provider.apiKey}`;
  }

  const wireMessages = messages.map((m) => {
    if (m.role === "tool") {
      return { role: "tool", tool_call_id: m.toolCallId ?? "call", content: m.content };
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: tc.argumentsJson },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });

  const wireTools = tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description ?? "",
      parameters: t.inputSchema ?? { type: "object", properties: {} },
    },
  }));

  let text = "";
  let reasoning = "";
  let sawTerminal = false;
  const toolAcc = new Map<number, { id: string; name: string; args: string }>();

  const res = await httpStreamSse(
    {
      method: "POST",
      url,
      headers,
      body: JSON.stringify({
        model: provider.model,
        messages: wireMessages,
        stream: true,
        ...(wireTools.length > 0 ? { tools: wireTools, tool_choice: "auto" } : {}),
      }),
      signal,
    },
    (ev) => {
      if (ev.data === "[DONE]") {
        sawTerminal = true;
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        // fail-open: ignore non-JSON keepalive SSE frames
        return;
      }
      if (!isRecord(parsed) || !Array.isArray(parsed.choices)) return;
      const choice = parsed.choices[0];
      if (!isRecord(choice)) return;
      if (typeof choice.finish_reason === "string" && choice.finish_reason.length > 0) {
        sawTerminal = true;
      }
      if (!isRecord(choice.delta)) return;
      const delta = choice.delta;

      if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
        reasoning += delta.reasoning_content;
        onEvent({
          type: "reasoning.delta",
          sessionId: turn.sessionId,
          turnId: turn.turnId,
          messageId: turn.messageId,
          delta: delta.reasoning_content,
        });
      }
      if (typeof delta.content === "string" && delta.content.length > 0) {
        text += delta.content;
        onEvent({
          type: "text.delta",
          sessionId: turn.sessionId,
          turnId: turn.turnId,
          messageId: turn.messageId,
          delta: delta.content,
        });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          if (!isRecord(tc)) continue;
          const index = typeof tc.index === "number" ? tc.index : 0;
          const current = toolAcc.get(index) ?? { id: `call_${randomUUID().slice(0, 8)}`, name: "", args: "" };
          if (typeof tc.id === "string" && tc.id) current.id = tc.id;
          if (isRecord(tc.function)) {
            if (typeof tc.function.name === "string" && tc.function.name) current.name += tc.function.name;
            if (typeof tc.function.arguments === "string") current.args += tc.function.arguments;
          }
          toolAcc.set(index, current);
        }
      }
    },
  );

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(
      `BYOK endpoint (${provider.label}) returned HTTP ${String(res.statusCode)}: ${truncateRedacted(res.rawErrorBody, 280)}`,
    );
  }

  const toolCalls: PendingToolCall[] = [...toolAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => ({ id: entry.id, name: entry.name, argumentsJson: entry.args }))
    .filter((entry) => entry.name.length > 0);

  return { text, reasoning, toolCalls, complete: sawTerminal };
}

async function runAnthropicRound(
  provider: PiByokProviderConfig,
  messages: readonly ChatTurnMessage[],
  tools: readonly McpToolSchema[],
  turn: ActiveTurnContext,
  signal: AbortSignal,
  onEvent: (event: NormalizedAgentEvent) => void,
): Promise<LlmRoundOutput> {
  const base = trimTrailingSlash(provider.baseUrl);
  const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;

  const systemText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const wireMessages: Array<Record<string, unknown>> = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      const toolResultBlock = {
        type: "tool_result",
        tool_use_id: m.toolCallId ?? "call",
        content: m.content,
      };
      const prev = wireMessages[wireMessages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        prev.content.push(toolResultBlock);
      } else {
        wireMessages.push({
          role: "user",
          content: [toolResultBlock],
        });
      }
    } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls) {
        const parsedArgs = parseToolArgumentsStrict(tc.argumentsJson);
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: parsedArgs.ok ? parsedArgs.args : {},
        });
      }
      wireMessages.push({ role: "assistant", content: blocks });
    } else {
      wireMessages.push({ role: m.role, content: m.content });
    }
  }

  const wireTools = tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    input_schema: t.inputSchema ?? { type: "object", properties: {} },
  }));

  let text = "";
  let reasoning = "";
  let sawTerminal = false;
  const blocks = new Map<number, { id: string; name: string; args: string }>();

  const res = await httpStreamSse(
    {
      method: "POST",
      url,
      headers: {
        "content-type": "application/json",
        "x-api-key": provider.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: provider.model,
        max_tokens: 4096,
        stream: true,
        ...(systemText ? { system: systemText } : {}),
        messages: wireMessages,
        ...(wireTools.length > 0 ? { tools: wireTools } : {}),
      }),
      signal,
    },
    (ev) => {
      if (!ev.data || ev.data === "[DONE]") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        // fail-open: skip non-JSON Anthropic SSE pings
        return;
      }
      if (!isRecord(parsed)) return;
      const type = typeof parsed.type === "string" ? parsed.type : ev.event;
      const idx = typeof parsed.index === "number" ? parsed.index : 0;

      if (type === "message_stop") {
        sawTerminal = true;
      } else if (type === "message_delta" && isRecord(parsed.delta) && typeof parsed.delta.stop_reason === "string" && parsed.delta.stop_reason.length > 0) {
        sawTerminal = true;
      } else if (type === "content_block_start" && isRecord(parsed.content_block)) {
        const cb = parsed.content_block;
        if (cb.type === "tool_use" && typeof cb.name === "string") {
          blocks.set(idx, {
            id: typeof cb.id === "string" ? cb.id : `toolu_${randomUUID().slice(0, 8)}`,
            name: cb.name,
            args: "",
          });
        }
      } else if (type === "content_block_delta" && isRecord(parsed.delta)) {
        const delta = parsed.delta;
        if (delta.type === "text_delta" && typeof delta.text === "string") {
          text += delta.text;
          onEvent({
            type: "text.delta",
            sessionId: turn.sessionId,
            turnId: turn.turnId,
            messageId: turn.messageId,
            delta: delta.text,
          });
        } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
          reasoning += delta.thinking;
          onEvent({
            type: "reasoning.delta",
            sessionId: turn.sessionId,
            turnId: turn.turnId,
            messageId: turn.messageId,
            delta: delta.thinking,
          });
        } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
          const entry = blocks.get(idx);
          if (entry) entry.args += delta.partial_json;
        }
      }
    },
  );

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(
      `Anthropic BYOK endpoint (${provider.label}) returned HTTP ${String(res.statusCode)}: ${truncateRedacted(res.rawErrorBody, 280)}`,
    );
  }

  const toolCalls: PendingToolCall[] = [...blocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => ({ id: entry.id, name: entry.name, argumentsJson: entry.args || "{}" }));

  return { text, reasoning, toolCalls, complete: sawTerminal };
}

async function runGoogleGeminiRound(
  provider: PiByokProviderConfig,
  messages: readonly ChatTurnMessage[],
  tools: readonly McpToolSchema[],
  turn: ActiveTurnContext,
  signal: AbortSignal,
  onEvent: (event: NormalizedAgentEvent) => void,
): Promise<LlmRoundOutput> {
  const base = trimTrailingSlash(provider.baseUrl);
  const url = `${base}/models/${encodeURIComponent(provider.model)}:streamGenerateContent?alt=sse`;
  const systemText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents: Array<Record<string, unknown>> = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      const fnRespPart = {
        functionResponse: { name: m.toolName ?? "tool", response: { result: m.content } },
      };
      const prev = contents[contents.length - 1];
      if (
        prev &&
        prev.role === "user" &&
        Array.isArray(prev.parts) &&
        prev.parts.every((p) => isRecord(p) && "functionResponse" in p)
      ) {
        prev.parts.push(fnRespPart);
      } else {
        contents.push({
          role: "user",
          parts: [fnRespPart],
        });
      }
    } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      contents.push({
        role: "model",
        parts: m.toolCalls.map((tc) => {
          const parsedArgs = parseToolArgumentsStrict(tc.argumentsJson);
          return {
            functionCall: { name: tc.name, args: parsedArgs.ok ? parsedArgs.args : {} },
          };
        }),
      });
    } else {
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      });
    }
  }

  let text = "";
  let sawCandidate = false;
  const toolCalls: PendingToolCall[] = [];

  const res = await httpStreamSse(
    {
      method: "POST",
      url,
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": provider.apiKey,
      },
      body: JSON.stringify({
        ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
        contents,
        ...(tools.length > 0
          ? {
              tools: [
                {
                  functionDeclarations: tools.map((t) => ({
                    name: t.name,
                    description: t.description ?? "",
                    parameters: t.inputSchema ?? { type: "object", properties: {} },
                  })),
                },
              ],
            }
          : {}),
      }),
      signal,
    },
    (ev) => {
      if (!ev.data || ev.data === "[DONE]") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        // fail-open: skip malformed SSE chunk
        return;
      }
      if (!isRecord(parsed) || !Array.isArray(parsed.candidates)) return;
      const cand = parsed.candidates[0];
      if (!isRecord(cand) || !isRecord(cand.content) || !Array.isArray(cand.content.parts)) return;
      sawCandidate = true;
      for (const part of cand.content.parts) {
        if (!isRecord(part)) continue;
        if (typeof part.text === "string" && part.text.length > 0) {
          text += part.text;
          onEvent({
            type: "text.delta",
            sessionId: turn.sessionId,
            turnId: turn.turnId,
            messageId: turn.messageId,
            delta: part.text,
          });
        }
        if (isRecord(part.functionCall) && typeof part.functionCall.name === "string") {
          toolCalls.push({
            id: `gem_${randomUUID().slice(0, 8)}`,
            name: part.functionCall.name,
            argumentsJson: JSON.stringify(part.functionCall.args ?? {}),
          });
        }
      }
    },
  );

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(
      `Google Gemini BYOK endpoint (${provider.label}) returned HTTP ${String(res.statusCode)}: ${truncateRedacted(res.rawErrorBody, 280)}`,
    );
  }

  return { text, reasoning: "", toolCalls, complete: sawCandidate };
}

/**
 * Executes a streaming Pi Local BYOK agent turn using the user's locally configured
 * text model provider + Local MCP Relay tools (including BYOK multimodal routing).
 */
export async function runPiByokTurn(req: PiByokTurnRequest): Promise<PiByokTurnResult> {
  req.signal.throwIfAborted();
  const turn: ActiveTurnContext = {
    sessionId: req.sessionId,
    turnId: req.turnId,
    messageId: req.messageId,
    skipCloudMcp: req.skipCloudMcp,
  };
  const tools = await req.relay.listAvailableTools(req.signal, { skipCloudMcp: req.skipCloudMcp });
  const messages = buildInitialMessages(req.history, req.userPrompt, req.systemInstructions);

  let cumulativeText = "";
  let cumulativeReasoning = "";

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    req.signal.throwIfAborted();
    let roundOut: LlmRoundOutput;
    if (req.provider.protocol === "anthropic") {
      roundOut = await runAnthropicRound(req.provider, messages, tools, turn, req.signal, req.onEvent);
    } else if (req.provider.protocol === "google") {
      roundOut = await runGoogleGeminiRound(req.provider, messages, tools, turn, req.signal, req.onEvent);
    } else {
      roundOut = await runOpenAiCompatibleRound(req.provider, messages, tools, turn, req.signal, req.onEvent);
    }

    cumulativeText += roundOut.text;
    cumulativeReasoning += roundOut.reasoning;

    if (roundOut.toolCalls.length === 0) {
      if (!roundOut.complete && roundOut.text.length === 0 && roundOut.reasoning.length === 0) {
        throw new Error(`BYOK endpoint (${req.provider.label}) closed the stream before returning a response`);
      }
      break;
    }

    // Fail-closed: never execute tool calls from an incomplete/truncated stream (even if partial args are empty).
    if (!roundOut.complete) {
      throw new Error(`BYOK endpoint (${req.provider.label}) terminated mid-stream before completing tool calls`);
    }
    const parsedCalls: Array<{ readonly tc: PendingToolCall; readonly parsed: ReturnType<typeof parseToolArgumentsStrict> }> =
      roundOut.toolCalls.map((tc) => ({ tc, parsed: parseToolArgumentsStrict(tc.argumentsJson) }));

    messages.push({
      role: "assistant",
      content: roundOut.text,
      toolCalls: roundOut.toolCalls,
    });

    for (const { tc, parsed } of parsedCalls) {
      req.signal.throwIfAborted();
      if (!parsed.ok) {
        messages.push({
          role: "tool",
          toolCallId: tc.id,
          toolName: tc.name,
          content: `Tool call rejected without execution: ${parsed.error}`,
        });
        continue;
      }
      const outcome = await req.relay.invokeToolDirect(tc.name, parsed.args, turn, req.signal);
      messages.push({
        role: "tool",
        toolCallId: tc.id,
        toolName: tc.name,
        content: outcome.text,
      });
    }
  }

  return {
    finalText: cumulativeText,
    finalReasoning: cumulativeReasoning,
  };
}
