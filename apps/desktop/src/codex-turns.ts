import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import * as electron from "electron";
import { systemProxy } from "./local-proxy.js";
import { DriverFailure } from "./local-driver.js";
import type { DriverInput, DriverProbe, LocalAgentDriver } from "./local-driver.js";
import { z } from "zod";
import { findAgent, startCodexWorker, CodexIncompatible, CodexUnavailable, CodexSignedOut, type CodexMessage, type CodexWorker } from "@open-design/desktop-adapters";

const id = z.string().min(1).max(256);
const object = z.record(z.string(), z.unknown());
async function initialize(worker: CodexWorker): Promise<DriverProbe["auth"]> {
  await worker.request("initialize", {
    clientInfo: { name: "opendesign_desktop", version: "1.0.0" }, capabilities: { experimentalApi: true },
  });
  worker.send({ method: "initialized" });
  const status = z.object({ authMethod: id.nullish(), requiresOpenaiAuth: z.boolean().optional() })
    .parse(await worker.request("getAuthStatus", { includeToken: false, refreshToken: false }));
  if (status.authMethod) return "in";
  // Custom providers may handle auth outside OpenAI's account manager.
  return status.requiresOpenaiAuth === false ? "unknown" : "out";
}

async function proxy() {
  const { session } = electron;
  if (!session.defaultSession) return;
  return systemProxy(url => session.defaultSession.resolveProxy(url), "https://chatgpt.com/");
}

async function probe(parent?: AbortSignal): Promise<DriverProbe> {
  const home = homedir();
  const program = await findAgent("codex", home);
  const info: DriverProbe = { installed: !!program, compatible: false, version: null, auth: "unknown", models: [] };
  if (!program) return info;
  const cwd = await mkdtemp(join(tmpdir(), "od-codex-probe-"));
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(12000), ...(parent ? [parent] : [])]);
  let worker: CodexWorker | undefined;
  try {
    worker = await startCodexWorker(cwd, signal, () => {}, true, await proxy());
    info.version = worker.version;
    info.auth = await initialize(worker);
    if (info.auth !== "out") {
      const result = z.object({ data: z.array(z.object({ id: z.string(), hidden: z.boolean().optional() })) })
        .parse(await worker.request("model/list", { limit: 50 }));
      info.models = result.data.filter(model => !model.hidden && /^[a-zA-Z0-9._-]{1,100}$/.test(model.id))
        .slice(0, 50).map(model => model.id);
    }
    info.compatible = !!info.version && info.auth === "in" && info.models.length > 0;
  } catch (error) {
    if (error instanceof CodexSignedOut) info.auth = "out";
    else if (error instanceof CodexUnavailable) info.installed = false;
    else if (!(error instanceof CodexIncompatible)) throw new DriverFailure("NETWORK_UNAVAILABLE");
    info.compatible = false;
  }
  finally {
    stop.abort();
    await worker?.closed;
    await rm(cwd, { recursive: true, force: true });
  }
  return info;
}

export const codexDriver: LocalAgentDriver = {
  id: "codex",
  probe,
  start(input, signal) {
    if (input.permissionMode !== "isolated") throw new DriverFailure("INCOMPATIBLE");
    const stop = new AbortController();
    return {
      done: runCodex(input, AbortSignal.any([signal, stop.signal])),
      stop: () => stop.abort(),
      respond: () => false,
    };
  },
};

async function runCodex(turn: DriverInput, signal: AbortSignal): Promise<void> {
  const stop = new AbortController();
  const until = AbortSignal.any([signal, stop.signal]);
  let worker: CodexWorker | undefined;
  const done = Promise.withResolvers<boolean>();
  let queue = Promise.resolve(), pending = 0;
  let threadId = "";
  let denied: DriverFailure | undefined, reset: number | undefined;
  function providerFailure(raw: unknown) {
    const parsed = z.object({ codexErrorInfo: z.union([z.string(), object]) }).safeParse(raw);
    if (!parsed.success) return;
    const detail = parsed.data.codexErrorInfo;
    const kind = typeof detail === "string" ? detail : Object.keys(detail)[0];
    if (kind === "usageLimitExceeded" || kind === "rateLimitExceeded" || kind?.endsWith("SpendLimitExceeded"))
      denied = new DriverFailure("QUOTA_EXCEEDED", reset);
    if (kind === "unauthorized") denied = new DriverFailure("SIGNED_OUT");
    if (kind === "modelNotFound") denied = new DriverFailure("MODEL_UNAVAILABLE");
    if (kind?.match(/^(httpConnectionFailed|responseStreamConnectionFailed|responseStreamDisconnected|responseTooManyFailedAttempts)$/))
      denied = new DriverFailure("NETWORK_UNAVAILABLE");
  }
  const fail = (): void => done.resolve(false);
  async function receive({ id: rpcId, method, params: p }: CodexMessage): Promise<void> {
    if (!worker || until.aborted) return;
    if (method === "account/updated" && !p?.authMode) { denied = new DriverFailure("SIGNED_OUT"); return fail(); }
    if (method === "account/rateLimits/updated") {
      const window = z.object({ usedPercent: z.number(), resetsAt: z.int().positive().max(253402300799).nullish() }).nullish();
      const parsed = z.object({ primary: window, secondary: window }).safeParse(p.rateLimits);
      if (parsed.success) reset = [parsed.data.primary, parsed.data.secondary].flatMap(item =>
        item && item.usedPercent >= 100 && item.resetsAt ? [item.resetsAt] : []).sort((a, b) => b - a)[0];
    }
    const matches = threadId && p?.threadId === threadId;
    if (rpcId !== undefined) {
      if (matches && method === "item/tool/call" && typeof p.tool === "string" && turn.mcp.tools.some(t => t.name === p.tool)) {
        const callId = id.parse(p.callId);
        turn.event({ type: "tool.started", callId, tool: p.tool });
        const result = await turn.mcp.call(p.tool, object.parse(p.arguments));
        if (until.aborted) return;
        turn.event({ type: "tool.finished", callId, tool: p.tool, ok: result.success });
        worker.send({ id: rpcId, result });
      } else {
        denied = new DriverFailure(method === "item/tool/requestUserInput" ? "INTERACTION_REQUIRED" : "NOT_ALLOWED");
        worker.send({ id: rpcId, error: { code: -32601, message: "Not allowed in a local Studio turn" } });
        fail();
      }
      return;
    }
    if (!matches) return;
    if (method === "error" && !p.willRetry) providerFailure(p.error);
    if (method === "item/started" || method === "item/completed") {
      const tool = z.object({ id, type: z.enum(["commandExecution", "fileChange", "mcpToolCall"]), status: z.string().optional() }).safeParse(p.item);
      if (tool.success) {
        const { type, status, id: callId } = tool.data;
        const category = type === "commandExecution" ? "command" : type === "fileChange" ? "file_edit" : "mcp";
        const start = method === "item/started";
        turn.event({ type: start ? "tool.started" : "tool.finished", tool: type, callId, category,
          ...(!start && { ok: status === "completed" }) });
        return;
      }
    }
    if (method === "item/agentMessage/delta" && typeof p.delta === "string") {
      turn.event({ type: "message.delta", messageId: id.parse(p.itemId), delta: p.delta });
    } else if (method === "item/completed") {
      const item = z.object({ type: z.literal("agentMessage"), id, text: z.string(), phase: z.string().nullish() }).safeParse(p.item);
      if (item.success) turn.event({ type: "message.complete", messageId: item.data.id, text: item.data.text,
        ...(item.data.phase && { phase: item.data.phase }) });
    } else if (method === "turn/completed") {
      const result = z.object({ error: z.unknown().optional() }).safeParse(p.turn);
      if (result.success && result.data.error) providerFailure(result.data.error);
      done.resolve(z.object({ status: z.literal("completed") }).safeParse(p.turn).success);
    }
  }

  try {
    worker = await startCodexWorker(turn.cwd, until, message => {
      if (++pending > 256) return fail();
      queue = queue.then(() => receive(message)).catch(fail).finally(() => { pending--; });
    }, false, await proxy().catch(() => { throw new DriverFailure("NETWORK_UNAVAILABLE"); }));
    void worker.closed.then(fail);
    if (await initialize(worker) !== "in") throw new CodexSignedOut();
    const model = turn.model === "default" ? undefined : turn.model;
    if (model) {
      const list = z.object({ data: z.array(z.object({ id })) }).parse(await worker.request("model/list", { limit: 50 }));
      if (!list.data.some(entry => entry.id === model)) throw new DriverFailure("MODEL_UNAVAILABLE");
    }
    const options = {
      cwd: worker.cwd, sandbox: "read-only", approvalPolicy: "never", runtimeWorkspaceRoots: [worker.cwd],
      developerInstructions: [turn.instructions, JSON.stringify(turn.skills)].filter(Boolean).join("\n"),
      ...(model && { model }),
    };
    let result: unknown;
    if (turn.resume) {
      try { result = await worker.request("thread/resume", { ...options, threadId: turn.resume, excludeTurns: true }); }
      catch { until.throwIfAborted(); } // An expired session can restart with the supplied cloud history.
    }
    result ??= await worker.request("thread/start", {
      ...options, environments: [], allowProviderModelFallback: false, dynamicTools: turn.mcp.tools.map(tool => ({ ...tool, type: "function" })),
    });
    const thread = z.object({ model: z.string().optional(), thread: z.object({ id }),
      approvalPolicy: z.literal("never"), sandbox: z.object({ type: z.literal("readOnly"), networkAccess: z.literal(false) }),
    }).parse(result);
    if (model && thread.model !== model) throw new DriverFailure("MODEL_UNAVAILABLE");
    threadId = thread.thread.id;
    turn.event({ type: "thread.started", threadId });
    await worker.request("turn/start", {
      threadId, environments: [], sandboxPolicy: { type: "readOnly", networkAccess: false }, approvalPolicy: "never",
      input: [{ type: "text", text: turn.prompt + (turn.attachments?.length ? "\n" + JSON.stringify(turn.attachments) : "") }],
      effort: turn.reasoning && turn.reasoning !== "default" ? turn.reasoning : null,
    });
    if (!await done.promise) throw Error("Local turn failed");
  } catch (error) {
    if (denied) throw denied;
    if (error instanceof CodexIncompatible) throw new DriverFailure("INCOMPATIBLE");
    if (error instanceof CodexUnavailable) throw new DriverFailure("NOT_INSTALLED");
    if (error instanceof CodexSignedOut) throw new DriverFailure("SIGNED_OUT");
    throw error;
  } finally {
    stop.abort();
    await worker?.closed;
  }
}
