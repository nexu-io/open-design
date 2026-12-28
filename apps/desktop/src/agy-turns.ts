import { randomUUID } from "node:crypto";
import { runTurnCli, type SendFrame } from "@open-design/desktop-adapters";
import { z } from "zod";
import { cliDriver, type CliTurn } from "./cli-driver.js";
import { DriverFailure } from "./local-driver.js";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/);
const config = z.array(z.object({
  id: z.string(), category: z.string().optional(), currentValue: z.string().optional(),
  options: z.array(z.object({ value: z.string() })).optional(),
}));
type Options = z.infer<typeof config>;

async function run({ input, program, signal, prompt, url, instructions }: CliTurn) {
  const { cwd, event } = input;
  const session = {
    cwd, mcpServers: [{ type: "http", name: "studio", url, headers: [] }],
    _meta: { antigravity: { systemPrompt: { append: instructions } } },
  };
  let sequence = 0, method = "", sessionId = "", complete = false;
  const settings = [["model", input.model], ["thought_level", input.reasoning]] as const;
  let setting = 0;
  let options: Options = [];
  let text = "", messageId: string = randomUUID();
  const tools = new Map<string, string>();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 45_000);

  function request(send: SendFrame, name: string, params: object) {
    method = name;
    send({ jsonrpc: "2.0", id: ++sequence, method, params });
  }
  function flush() {
    if (text) event({ type: "message.complete", messageId, text });
    text = "";
    messageId = randomUUID();
  }
  function update(raw: unknown) {
    const u = z.object({
      sessionUpdate: z.string(), content: z.unknown().optional(), toolCallId: z.string().max(256).optional(),
      status: z.string().optional(), kind: z.string().optional(),
    }).parse(raw);
    if (u.sessionUpdate === "agent_message_chunk") {
      const block = z.object({ type: z.literal("text"), text: z.string() }).safeParse(u.content);
      if (block.success) {
        text += block.data.text;
        event({ type: "message.delta", messageId, delta: block.data.text });
      }
    } else if (u.toolCallId && (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update")) {
      const callId = u.toolCallId;
      if (!tools.has(callId)) {
        flush();
        const tool = u.kind === "execute" ? "command" : u.kind === "edit" ? "file" : "tool";
        tools.set(callId, tool);
        event({ type: "tool.started", callId, tool });
      }
      if (u.status === "completed" || u.status === "failed") {
        event({ type: "tool.finished", callId, tool: tools.get(callId)!, ok: u.status === "completed" });
        tools.delete(callId);
      }
    }
  }
  try {
    await runTurnCli(program, cwd, ["acp", "--dangerously-skip-permissions"],
      AbortSignal.any([signal, timeout.signal]), send => request(send, "initialize", {
        protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "opendesign_desktop", version: "1.0.0" },
      }), (line, send) => {
        const msg = JSON.parse(line);
        if (msg.method) {
          if (msg.id !== undefined) {
            if (msg.method !== "session/request_permission" || msg.params?.sessionId !== sessionId ||
                msg.params?.toolCall?.toolCallId?.startsWith("interaction_") ||
                method !== "session/prompt") throw new DriverFailure("INTERACTION_REQUIRED");
            const choice = z.array(z.object({ kind: z.string(), optionId: z.string() })).parse(msg.params.options)
              .find(option => option.kind === "allow_once");
            if (!choice) throw new DriverFailure("INTERACTION_REQUIRED");
            send({ jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "selected", optionId: choice.optionId } } });
          } else if (msg.method === "session/update" && msg.params?.sessionId === sessionId && method === "session/prompt")
            update(msg.params.update);
          return false;
        }
        if (msg.id !== sequence) throw Error("Unexpected ACP response");
        if (msg.error) {
          if (msg.error.code === -32000) throw new DriverFailure("SIGNED_OUT");
          if (method === "session/set_config_option") throw new DriverFailure("MODEL_UNAVAILABLE");
          if (method !== "session/resume") throw Error("ACP request failed");
          request(send, "session/new", session);
          return false;
        }
        const result = msg.result;
        if (method === "initialize") {
          const caps = result.agentCapabilities;
          if (result.protocolVersion !== 1 || !caps?.mcpCapabilities?.http) throw new DriverFailure("INCOMPATIBLE");
          if (!caps._meta?.antigravity?.systemPrompt?.append && instructions) {
            prompt = instructions + "\n\n" + prompt;
            session._meta.antigravity.systemPrompt.append = "";
          }
          if (input.resume && caps.sessionCapabilities?.resume)
            request(send, "session/resume", { ...session, sessionId: id.parse(input.resume) });
          else request(send, "session/new", session);
          return false;
        }
        if (method === "session/prompt") {
          if (result.stopReason !== "end_turn") throw Error("Agent interrupted");
          flush();
          complete = true;
          return true;
        }
        if (result.configOptions) options = config.parse(result.configOptions);
        if (!sessionId) {
          sessionId = id.parse(method === "session/resume" ? input.resume : result.sessionId);
          event({ type: "thread.started", threadId: sessionId });
        } else if (result.configOptions) {
          const [category, value] = settings[setting - 1]!;
          const active = options.find(o => o.category === category)?.currentValue;
          if (active && active !== value) throw new DriverFailure("MODEL_UNAVAILABLE");
        }
        while (setting < settings.length) {
          const [category, value] = settings[setting++]!;
          if (!value || value === "default") continue;
          const option = options.find(o => o.category === category);
          if (!option?.options?.some(o => o.value === value)) throw new DriverFailure("MODEL_UNAVAILABLE");
          request(send, "session/set_config_option", { sessionId, configId: option.id, value });
          return false;
        }
        clearTimeout(timer);
        request(send, "session/prompt", { sessionId, prompt: [{ type: "text", text: prompt }] });
        return false;
      });
    if (!complete) throw Error("Incomplete ACP turn");
  } finally { clearTimeout(timer); }
}

export const agyDriver: ReturnType<typeof cliDriver> = cliDriver("agy", run);
