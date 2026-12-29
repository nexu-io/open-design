import { runClaudeCli } from "@open-design/desktop-adapters";
import { z } from "zod";
import { checkedClaude, probeClaude, type ClaudeInstallation } from "./claude-probe.js";
import { turnMcp } from "./turn-mcp.js";
import { DriverFailure, type LocalAgentDriver, type DriverInput } from "./local-driver.js";

const session = z.uuid();
const id = z.string().min(1).max(256);
interface CliTurn extends ClaudeInstallation {
  input: DriverInput;
  signal: AbortSignal;
  url: string;
}

function studioTool(name: unknown, input: DriverInput): boolean {
  return input.mcp.tools.some(tool => name === "mcp__studio__" + tool.name);
}

function quota(seconds: unknown): DriverFailure {
  // Claude uses Unix seconds. Never forward raw provider messages or account data.
  const reset = typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0 && seconds < 253402300800
    ? seconds : undefined;
  return new DriverFailure("QUOTA_EXCEEDED", reset);
}

async function attempt({ program, proxy, input, signal, url }: CliTurn, resume?: string) {
  const { event, model, reasoning } = input;
  if (reasoning && !["default", "low", "medium", "high", "xhigh"].includes(reasoning))
    throw new DriverFailure("MODEL_UNAVAILABLE");
  const instructions = [input.instructions, JSON.stringify(input.skills)].filter(Boolean).join("\n");
  const prompt = input.attachments?.length
    ? input.prompt + "\nAttachments for reference only:\n" + JSON.stringify(input.attachments)
    : input.prompt;
  // --bare would also turn off the user's subscription login. Restricted
  // mode plus an empty built-in tool set leaves only our per-turn MCP.
  const args = ["-p", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
    "--include-partial-messages", "--restricted", "--tools", "", "--permission-mode", "dontAsk",
    "--setting-sources", "", "--disable-slash-commands", "--no-chrome", "--system-prompt-snapshot", "off",
    "--settings", JSON.stringify({ disableAllHooks: true, autoMemoryEnabled: false, disableClaudeAiConnectors: true,
      enableArtifact: false, disableSkillShellExecution: true, disableBundledSkills: true }),
    "--strict-mcp-config", "--allowedTools", "mcp__studio__*",
    "--mcp-config", JSON.stringify({ mcpServers: { studio: { type: "http", url } } }),
    "--append-system-prompt", instructions,
    ...(model && model !== "default" ? ["--model", model] : []),
    ...(reasoning && reasoning !== "default" ? ["--effort", reasoning] : []),
    ...(resume ? ["--resume", session.parse(resume)] : [])];
  const tools = new Map<string, string>();
  let messageId = "", started = false, complete = false, expired = false;
  await runClaudeCli(program, input.cwd, args, signal, send => {
    send({ type: "user", message: { role: "user", content: prompt }, parent_tool_use_id: null, session_id: "" });
  }, line => {
    const msg = JSON.parse(line);
    if (msg.type === "control_request")
      throw new DriverFailure(msg.request?.subtype === "can_use_tool" ? "NOT_ALLOWED" : "INTERACTION_REQUIRED");
    if (msg.parent_tool_use_id) return false;
    if (msg.type === "rate_limit_event" && msg.rate_limit_info?.status === "rejected")
      throw quota(msg.rate_limit_info.resetsAt);
    if (msg.type === "system" && msg.subtype === "api_retry") {
      if (msg.usage_limit || msg.error === "rate_limit") throw quota(msg.usage_limit?.resets_at);
      if (msg.error_status === 401 || msg.error === "authentication_failed") throw new DriverFailure("SIGNED_OUT");
      if (msg.error_status === null || msg.no_response) throw new DriverFailure("NETWORK_UNAVAILABLE");
    }
    if (msg.type === "system" && ["hook_started", "plugin_install"].includes(msg.subtype))
      throw new DriverFailure("NOT_ALLOWED");
    if (msg.type === "system" && msg.subtype === "init") {
      // Refuse unexpected tools even if a managed policy or a future CLI
      // changes how the flags are interpreted. Never publish init metadata.
      if (msg.permissionMode !== "dontAsk" || !Array.isArray(msg.tools) ||
          msg.tools.some((name: unknown) => name !== "EndConversation" && !studioTool(name, input)) ||
          msg.plugins?.length || msg.memory_paths?.length ||
          !Array.isArray(msg.mcp_servers) || msg.mcp_servers.length !== 1 || msg.mcp_servers[0]?.name !== "studio")
        throw new DriverFailure("NOT_ALLOWED");
      if (msg.mcp_servers[0].status !== "connected") throw new DriverFailure("NETWORK_UNAVAILABLE");
      const threadId = session.parse(msg.session_id);
      if (resume && threadId !== resume) throw Error("Unexpected Claude session");
      if (model && model !== "default" && typeof msg.model === "string" &&
          !msg.model.toLowerCase().split("-").includes(model)) throw new DriverFailure("MODEL_UNAVAILABLE");
      started = true;
      event({ type: "thread.started", threadId });
    } else if (msg.type === "stream_event") {
      const block = msg.event;
      if (block.type === "message_start") messageId = id.parse(block.message.id);
      if (messageId && block.type === "content_block_delta" && block.delta?.type === "text_delta")
        event({ type: "message.delta", messageId, delta: z.string().parse(block.delta.text) });
    } else if (msg.type === "assistant" || msg.type === "user") {
      if (msg.error === "authentication_failed") throw new DriverFailure("SIGNED_OUT");
      if (msg.error === "rate_limit" || msg.error === "billing_error")
        throw quota(msg.api_error_params?.rate_limit_info?.resetsAt ?? msg.usage_limit?.resets_at);
      if (msg.error === "network_error") throw new DriverFailure("NETWORK_UNAVAILABLE");
      if (msg.error === "model_not_found" || (model && msg.error === "invalid_request"))
        throw new DriverFailure("MODEL_UNAVAILABLE");
      if (msg.error) throw Error("Claude rejected request");
      if (!Array.isArray(msg.message?.content)) return false;
      for (const block of msg.message.content) {
        if (msg.type === "assistant" && block.type === "text")
          event({ type: "message.complete", messageId: id.parse(msg.message.id), text: z.string().parse(block.text) });
        if (msg.type === "assistant" && block.type === "tool_use") {
          if (block.name === "EndConversation") continue;
          if (!studioTool(block.name, input)) throw new DriverFailure("NOT_ALLOWED");
          const callId = id.parse(block.id), tool = block.name;
          tools.set(callId, tool);
          event({ type: "tool.started", callId, tool });
        }
        if (msg.type === "user" && block.type === "tool_result" && tools.has(block.tool_use_id)) {
          const callId = block.tool_use_id;
          event({ type: "tool.finished", callId, tool: tools.get(callId)!, ok: !block.is_error });
          tools.delete(callId);
        }
      }
    } else if (msg.type === "result") {
      if (msg.permission_denials?.length) throw new DriverFailure("NOT_ALLOWED");
      if (msg.is_error || msg.subtype !== "success") {
        const detail = [msg.result, ...(Array.isArray(msg.errors) ? msg.errors : [])].join(" ");
        if (/not logged in|authentication failed|please run \/login/i.test(detail)) throw new DriverFailure("SIGNED_OUT");
        if (/\b(?:ENETUNREACH|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|connection error)\b/i.test(detail))
          throw new DriverFailure("NETWORK_UNAVAILABLE");
        if (/model.*(?:unavailable|not found|does not exist)/i.test(detail)) throw new DriverFailure("MODEL_UNAVAILABLE");
        // Never repeat a prompt after work may have started.
        if (!resume || started || !/no conversation found|session (?:not found|expired)/i.test(detail))
          throw Error("Claude turn failed");
        expired = true;
      } else complete = started;
      return true;
    }
    return false;
  }, proxy);
  if (!complete && !expired) throw Error("Incomplete Claude turn");
  return complete;
}

export const claudeDriver: LocalAgentDriver = {
  id: "claude",
  probe: probeClaude,
  start(input, parent) {
    const stop = new AbortController();
    const signal = AbortSignal.any([parent, stop.signal, AbortSignal.timeout(25 * 60_000)]);
    async function execute() {
      if (input.permissionMode !== "isolated") throw new DriverFailure("NOT_ALLOWED");
      const cli = await checkedClaude(input.model, signal);
      const url = await turnMcp(input.mcp, signal);
      const turn = { ...cli, input, signal, url };
      if (!await attempt(turn, input.resume)) await attempt(turn);
      signal.throwIfAborted();
    }
    return { done: execute().finally(() => stop.abort()), stop: () => stop.abort(), respond: () => false };
  },
};
