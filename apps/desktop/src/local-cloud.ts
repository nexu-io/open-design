import type { StudioIdentity } from "./local-session.js";
import type { LocalDevice } from "./local-agent.js";
import { randomUUID } from "node:crypto";
import { CapabilityDenied } from "./ipc-transport.js";
import { z } from "zod";
import type { LocalStartInput } from "@open-design/bridge-contract";
import { deletedChat, localJson as requestJson } from "./local-http.js";
import { studio } from "./project-route.js";

const turnId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const mcp = z.object({
  url: z.enum(["https://apps.open-design.ai/mcp", studio + "mcp"]),
  token: z.string().min(12).max(8192).regex(/^[\w.~-]+$/),
  expiresAt: z.union([z.number(), z.string()]).transform(value => typeof value === "string" ? Date.parse(value) : value)
    .refine(time => Number.isFinite(time) && time > Date.now()),
});
const cursor = z.union([z.string().min(1).max(256), z.int().nonnegative()]).optional();
const grant = z.object({
  turnId, historyCursor: cursor, instructions: z.string(), skills: z.unknown().optional(), context: z.unknown().optional(), mcp,
});
const tools = z.object({ tools: z.array(z.object({
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/), description: z.string().default(""),
  inputSchema: z.record(z.string(), z.unknown()),
})).max(256) });
const result = z.object({
  isError: z.boolean().optional(), structuredContent: z.unknown().optional(), content: z.array(z.object({
    type: z.string(), text: z.string().optional(), mimeType: z.string().optional(), data: z.string().optional(),
  })),
});
export interface LocalGrant {
  turnId: string;
  historyCursor?: string | number | undefined;
  instructions: string;
  skills?: unknown;
  context?: unknown;
  mcp: { url: string; token: string; expiresAt: number };
}
export type LocalEvent = { turnId: string; seq: number; event: Record<string, string | boolean> };
export type Outcome = "completed" | "stopped" | "failed";

export interface Cloud {
  readonly revoked?: AbortSignal | undefined;
  verify(signal: AbortSignal): Promise<void>;
  deleted(chatId: string, signal: AbortSignal): Promise<boolean>;
  create(input: LocalStartInput, device: LocalDevice): Promise<LocalGrant>;
  renew(signal: AbortSignal): Promise<number>;
  list(signal: AbortSignal): Promise<import("./local-driver.js").DriverMcp["tools"]>;
  call(name: string, args: object, signal: AbortSignal): Promise<{ success: boolean; contentItems: object[] }>;
  save(events: LocalEvent[], signal: AbortSignal): Promise<number>;
  finish(status: Outcome, signal: AbortSignal, localFilesChanged?: boolean, error?: string): Promise<string | number | undefined>;
}

// Session and tool credentials have disjoint audiences. Only host code builds
// request destinations. Never follow redirects or forward credentials to Codex.
export function localCloud(
  account: string, workspace: string, cookie: string, resolveProxy?: (url: string) => Promise<string>, identity?: StudioIdentity,
): Cloud {
  // Include retries, event delivery and finalization. A revoked turn may not
  // use its saved credentials even to report that it stopped.
  async function localJson(url: string, auth: Record<string, string>, signal: AbortSignal, body?: object) {
    const until = identity ? AbortSignal.any([identity.revoked, signal]) : signal;
    until.throwIfAborted();
    await identity?.check(until);
    until.throwIfAborted();
    return requestJson(url, auth, until, body, resolveProxy);
  }
  const headers = { Cookie: "om_session=" + cookie, Origin: new URL(studio).origin };
  let base = "", lease: LocalGrant["mcp"] | undefined;
  let sequence = 0, attemptId = "";
  function post(path: string, body: object, signal: AbortSignal) {
    return localJson(base + path, headers, AbortSignal.any([signal, AbortSignal.timeout(5000)]), { ...body, attemptId });
  }
  async function rpc(method: string, params: object, signal: AbortSignal, notification = false): Promise<unknown> {
    if (!lease || Date.now() >= lease.expiresAt) throw Error("Expired MCP lease");
    const id = ++sequence;
    const reply = await localJson(lease.url, {
      Authorization: "Bearer " + lease.token, Accept: "application/json, text/event-stream",
    }, AbortSignal.any([signal, AbortSignal.timeout(method === "tools/call" ? 330_000 : 20_000)]),
    { jsonrpc: "2.0", ...(!notification && { id }), method, params });
    if (notification) return;
    const response = z.object({ id: z.literal(id), result: z.unknown().optional(), error: z.unknown().optional() }).parse(reply);
    if (response.error && method === "tools/call")
      return { isError: true, content: [{ type: "text", text: JSON.stringify(response.error) }] };
    if (response.error) throw Error("MCP request failed");
    return response.result;
  }
  return {
    revoked: identity?.revoked,
    async verify(signal) {
      const response = await localJson(studio + "auth/me", headers, AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      const verified = z.object({ authenticated: z.literal(true), user: z.object({ id: z.literal(account) }),
        activeWorkspaceId: z.literal(workspace) }).safeParse(response);
      if (!verified.success) {
        identity?.revoke();
        throw new CapabilityDenied("FORBIDDEN");
      }
    },
    async deleted(chatId, signal) {
      return await localJson(studio + "cloud-api/super-agent/chats/" + chatId, headers,
        AbortSignal.any([signal, AbortSignal.timeout(5000)])) === deletedChat;
    },
    async create(input, device) {
      base = studio + "cloud-api/super-agent/chats/" + input.chatId + "/local-turns";
      // Let an in-flight reservation settle even on Stop so we can finish it.
      attemptId = randomUUID();
      const { requestId, engine, prompt, model, reasoning, attachments } = input;
      const reserve = () => post("", { requestId, engine, prompt, model, reasoning, attachments, ...device }, AbortSignal.timeout(2000));
      const response = await reserve().catch(error => {
        if (error instanceof CapabilityDenied && error.code !== "TRANSIENT_IO") throw error;
        return reserve(); // Same in-memory attempt, even if the first response was lost.
      });
      const id = z.object({ turnId }).parse(response).turnId;
      base += "/" + id;
      const parsed = grant.safeParse(response);
      if (!parsed.success) {
        await post("/finish", { status: "failed" }, AbortSignal.timeout(1500));
        throw Error("Invalid turn grant");
      }
      lease = parsed.data.mcp;
      return parsed.data;
    },
    async renew(signal) {
      await this.verify(signal);
      lease = z.object({ mcp }).parse(await post("/renew", {}, signal)).mcp;
      return lease.expiresAt;
    },
    async list(signal) {
      await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {},
        clientInfo: { name: "opendesign_desktop", version: "1.0.0" } }, signal);
      await rpc("notifications/initialized", {}, signal, true);
      return tools.parse(await rpc("tools/list", {}, signal)).tools;
    },
    async call(name, args, signal) {
      const reply = result.parse(await rpc("tools/call", { name, arguments: args }, signal));
      const contentItems: object[] = reply.content.map(item =>
        item.type === "image" && item.data && /^image\/(png|jpeg|webp)$/.test(item.mimeType ?? "")
          ? { type: "inputImage", imageUrl: "data:" + item.mimeType + ";base64," + item.data }
          : { type: "inputText", text: item.text ?? "" });
      if (reply.structuredContent !== undefined)
        contentItems.push({ type: "inputText", text: JSON.stringify(reply.structuredContent) });
      return { success: !reply.isError, contentItems };
    },
    async save(events, signal) {
      return z.object({ ackSeq: z.int().nonnegative() }).parse(await post("/events", { events }, signal)).ackSeq;
    },
    async finish(status, signal, localFilesChanged = false, error) {
      lease = undefined;
      const result = await post("/finish", { status, localFilesChanged, ...((status === "failed" || error === "INTERRUPTED") && { error }) }, signal);
      return z.object({ historyCursor: cursor }).parse(result).historyCursor;
    },
  };
}
