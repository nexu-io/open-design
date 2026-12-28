import { z } from "zod";
import { startCodexWorker, CodexSignedOut, type CodexMessage, type CodexWorker } from "@open-design/desktop-adapters";

const id = z.string().min(1).max(256);
const object = z.record(z.string(), z.unknown());
export interface CodexTurn {
  prompt: string;
  instructions: string;
  model?: string | undefined;
  reasoning?: string | undefined;
  tools: { name: string; description: string; inputSchema: Record<string, unknown> }[];
}

export interface CodexSink {
  event(value: Record<string, string | boolean>): void;
  tool(name: string, args: object): Promise<{ success: boolean; contentItems: object[] }>;
  confirm(kind: "command" | "file", summary: string): Promise<boolean>;
}

// One ephemeral process per turn. Cloud history is supplied as context.
// Untrusted thread IDs and project paths never select a local session or cwd.
export async function runCodex(
  home: string, signal: AbortSignal, turn: CodexTurn, sink: CodexSink,
): Promise<void> {
  const stop = new AbortController();
  const until = AbortSignal.any([signal, stop.signal]);
  let worker: CodexWorker | undefined;
  const done = Promise.withResolvers<boolean>();
  let queue = Promise.resolve(), pending = 0;
  let threadId = "";
  const fail = (): void => done.resolve(false);
  async function receive({ id: rpcId, method, params: p }: CodexMessage): Promise<void> {
    if (!worker || until.aborted) return;
    if (method === "account/updated" && !p?.authMode) return fail();
    const matches = threadId && p?.threadId === threadId;
    if (rpcId !== undefined) {
      if (matches && method === "item/tool/call" && typeof p.tool === "string" && turn.tools.some(t => t.name === p.tool)) {
        const callId = id.parse(p.callId);
        sink.event({ type: "tool.started", callId, tool: p.tool });
        const result = await sink.tool(p.tool, object.parse(p.arguments));
        if (until.aborted) return;
        sink.event({ type: "tool.finished", callId, tool: p.tool, ok: result.success });
        worker.send({ id: rpcId, result });
      } else if (matches && (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval")) {
        const command = method.includes("commandExecution");
        const summary = command ? p.command : p.reason;
        const allow = !p.grantRoot && !p.additionalPermissions && !p.networkApprovalContext &&
          typeof summary === "string" && summary.length > 0 && summary.length <= 2048 &&
          await sink.confirm(command ? "command" : "file", summary);
        if (!until.aborted) worker.send({ id: rpcId, result: { decision: allow ? "accept" : "decline" } });
      } else worker.send({ id: rpcId, error: { code: -32601, message: "Unsupported request" } });
      return;
    }
    if (!matches) return;
    if (method === "item/agentMessage/delta" && typeof p.delta === "string") {
      sink.event({ type: "message.delta", messageId: id.parse(p.itemId), delta: p.delta });
    } else if (method === "item/completed") {
      const item = z.object({ type: z.literal("agentMessage"), id, text: z.string(), phase: z.string().nullish() }).safeParse(p.item);
      if (item.success) sink.event({ type: "message.complete", messageId: item.data.id, text: item.data.text,
        ...(item.data.phase && { phase: item.data.phase }) });
    } else if (method === "turn/completed") {
      done.resolve(z.object({ status: z.literal("completed") }).safeParse(p.turn).success);
    }
  }

  try {
    worker = await startCodexWorker(home, until, message => {
      if (++pending > 256) return fail();
      queue = queue.then(() => receive(message)).catch(fail).finally(() => { pending--; });
    });
    void worker.closed.then(fail);
    await worker.request("initialize", {
      clientInfo: { name: "opendesign_desktop", version: "1.0.0" }, capabilities: { experimentalApi: true },
    });
    worker.send({ method: "initialized" });
    const status = await worker.request("getAuthStatus", { includeToken: false, refreshToken: false });
    if (!z.object({ authMethod: id }).safeParse(status).success) throw new CodexSignedOut();
    const result = await worker.request("thread/start", {
      cwd: worker.cwd, ephemeral: true, environments: [], sandbox: "read-only", approvalPolicy: "on-request",
      developerInstructions: turn.instructions, dynamicTools: turn.tools.map(tool => ({ ...tool, type: "function" })),
      ...(turn.model && turn.model !== "default" && { model: turn.model }),
    });
    threadId = z.object({ thread: z.object({ id }) }).parse(result).thread.id;
    sink.event({ type: "thread.started", threadId });
    await worker.request("turn/start", {
      threadId, input: [{ type: "text", text: turn.prompt }],
      effort: turn.reasoning && turn.reasoning !== "default" ? turn.reasoning : null,
    });
    if (!await done.promise) throw Error("Local turn failed");
  } finally {
    stop.abort();
    await worker?.closed;
  }
}
