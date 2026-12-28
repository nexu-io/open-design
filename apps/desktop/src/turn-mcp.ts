import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";
import type { DriverMcp } from "./local-driver.js";

const request = z.object({
  jsonrpc: z.literal("2.0"), id: z.union([z.string().max(256), z.int()]).optional(),
  method: z.string(), params: z.record(z.string(), z.unknown()).optional(),
});
const call = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) });

async function dispatch(req: IncomingMessage, mcp: DriverMcp, signal: AbortSignal) {
  let body = "";
  for await (const chunk of req.setEncoding("utf8")) {
    body += chunk;
    if (body.length > 1_048_576) throw Error("Oversized tool request");
  }
  signal.throwIfAborted();
  const { id, method, params } = request.parse(JSON.parse(body));
  if (id === undefined) return;
  const reply = { jsonrpc: "2.0", id };
  if (method === "initialize") return { ...reply, result: {
    protocolVersion: "2025-06-18", capabilities: { tools: {} },
    serverInfo: { name: "studio", version: "1.0.0" },
  } };
  if (method === "ping") return { ...reply, result: {} };
  if (method === "tools/list") return { ...reply, result: { tools: mcp.tools } };
  if (method !== "tools/call") return { ...reply, error: { code: -32601, message: "Unsupported method" } };
  const input = call.parse(params);
  if (!mcp.tools.some(tool => tool.name === input.name))
    return { ...reply, error: { code: -32602, message: "Unknown tool" } };
  const output = await mcp.call(input.name, input.arguments);
  const content = output.contentItems.map(item => {
    const image = "imageUrl" in item && typeof item.imageUrl === "string" &&
      /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(item.imageUrl);
    return image ? { type: "image", mimeType: image[1], data: image[2] } :
      { type: "text", text: "text" in item && typeof item.text === "string" ? item.text : "" };
  });
  return { ...reply, result: { content, isError: !output.success } };
}

// Each turn has a fresh, unguessable loopback route. No upstream URL, headers,
// credentials or arbitrary JSON-RPC methods cross this boundary.
export async function turnMcp(mcp: DriverMcp, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const route = "/" + randomUUID();
  let host = "";
  const server = createServer({ requestTimeout: 10_000 }, (req, res) => {
    if (signal.aborted || req.headers.host !== host || req.headers.origin || req.url !== route)
      return void res.writeHead(404).end();
    if (req.method !== "POST") return void res.writeHead(405).end();
    void dispatch(req, mcp, signal).then(reply => {
      if (!reply) res.writeHead(202).end();
      else res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
    }, () => res.writeHead(400).end());
  });
  server.maxConnections = 8;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const close = () => { server.close(); server.closeAllConnections(); };
  const address = server.address();
  if (!address || typeof address === "string" || signal.aborted) {
    close();
    throw Error("Studio tools unavailable");
  }
  signal.addEventListener("abort", close, { once: true });
  host = "127.0.0.1:" + address.port;
  return "http://" + host + route;
}
