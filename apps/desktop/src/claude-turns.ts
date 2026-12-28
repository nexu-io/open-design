import { runTurnCli } from "@open-design/desktop-adapters";
import { z } from "zod";
import { cliDriver, type CliTurn } from "./cli-driver.js";
import { DriverFailure } from "./local-driver.js";

const session = z.uuid();
const id = z.string().min(1).max(256);
const toolName = z.string().regex(/^[a-zA-Z0-9_.:-]{1,256}$/);

async function attempt({ program, input, signal, url, prompt, instructions }: CliTurn, resume?: string) {
  const { event, model, reasoning } = input;
  if (reasoning && !["default", "low", "medium", "high", "xhigh"].includes(reasoning))
    throw new DriverFailure("MODEL_UNAVAILABLE");
  const args = ["-p", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
    "--include-partial-messages", "--permission-mode", "bypassPermissions", "--permission-prompt-tool", "stdio",
    "--mcp-config", JSON.stringify({ mcpServers: { studio: { type: "http", url } } }),
    ...(instructions ? ["--append-system-prompt", instructions] : []),
    ...(model && model !== "default" ? ["--model", model] : []),
    ...(reasoning && reasoning !== "default" ? ["--effort", reasoning] : []),
    ...(resume ? ["--resume", session.parse(resume)] : [])];
  const tools = new Map<string, string>();
  let messageId = "", started = false, complete = false, expired = false;
  await runTurnCli(program, input.cwd, args, signal, send => {
    send({ type: "user", message: { role: "user", content: prompt }, parent_tool_use_id: null, session_id: "" });
  }, line => {
    const msg = JSON.parse(line);
    if (msg.type === "control_request") throw new DriverFailure("INTERACTION_REQUIRED");
    if (msg.parent_tool_use_id) return false;
    if (msg.type === "system" && msg.subtype === "init") {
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
      if (msg.error === "model_not_found" || (model && msg.error === "invalid_request"))
        throw new DriverFailure("MODEL_UNAVAILABLE");
      if (msg.error) throw Error("Claude rejected request");
      if (!Array.isArray(msg.message?.content)) return false;
      for (const block of msg.message.content) {
        if (msg.type === "assistant" && block.type === "text")
          event({ type: "message.complete", messageId: id.parse(msg.message.id), text: z.string().parse(block.text) });
        if (msg.type === "assistant" && block.type === "tool_use") {
          const callId = id.parse(block.id), tool = toolName.parse(block.name);
          if (tool === "AskUserQuestion") throw new DriverFailure("INTERACTION_REQUIRED");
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
      if (msg.is_error || msg.subtype !== "success") {
        const detail = [msg.result, ...(Array.isArray(msg.errors) ? msg.errors : [])].join(" ");
        if (/not logged in|authentication failed|please run \/login/i.test(detail)) throw new DriverFailure("SIGNED_OUT");
        if (/model.*(?:unavailable|not found|does not exist)/i.test(detail)) throw new DriverFailure("MODEL_UNAVAILABLE");
        // Never repeat a prompt after work may have started.
        if (!resume || started || !/no conversation found|session (?:not found|expired)/i.test(detail))
          throw Error("Claude turn failed");
        expired = true;
      } else complete = started;
      return true;
    }
    return false;
  });
  if (!complete && !expired) throw Error("Incomplete Claude turn");
  return complete;
}

export const claudeDriver: ReturnType<typeof cliDriver> = cliDriver("claude", async turn => {
  if (!await attempt(turn, turn.input.resume)) await attempt(turn);
});
