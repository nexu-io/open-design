import { CapabilityDenied } from "./ipc-transport.js";
import * as https from "node:https";
import { systemProxy } from "./local-proxy.js";
import type { IncomingMessage } from "node:http";

export const deletedChat: unique symbol = Symbol("deleted-chat");

// Node HTTPS does not follow redirects, access the Chromium cache, run
// service workers or attach ambient cookies. Never include response text
// or headers in exceptions that could reach crash reporting.
async function jsonRequest(
  url: string, headers: Record<string, string>, signal: AbortSignal, method: string, body?: object, resolveProxy?: (url: string) => Promise<string>,
): Promise<IncomingMessage> {
  signal.throwIfAborted();
  const proxy = resolveProxy && await systemProxy(resolveProxy, url);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const agent = proxy ? new https.Agent({ proxyEnv: { HTTPS_PROXY: proxy } }) : undefined;
    const req = https.request(url, { method, signal, agent, headers: { ...headers, "Cache-Control": "no-store" } });
    req.on("error", () => reject(new CapabilityDenied("TRANSIENT_IO")));
    req.once("response", response => {
      if (response.statusCode === 404 && method === "GET") return resolve(response);
      if (![200, 201, 202, 204].includes(response.statusCode ?? 0)) {
        response.destroy();
        const status = response.statusCode ?? 0;
        reject(new CapabilityDenied(status === 409 ? "CONFLICT" : status >= 500 ? "TRANSIENT_IO" : "FORBIDDEN"));
      } else resolve(response);
    });
    req.end(body && JSON.stringify(body));
  });
}

export async function localJson(
  url: string, headers: Record<string, string>, signal: AbortSignal, body?: object, resolveProxy?: (url: string) => Promise<string>,
): Promise<unknown> {
  const response = await jsonRequest(url, { ...headers, "Content-Type": "application/json" }, signal, body ? "POST" : "GET", body, resolveProxy);
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.length;
    if (length > 8_000_000) throw Error("Studio response too large");
    chunks.push(chunk);
  }
  const data = length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
  if (response.statusCode === 404) {
    if (data?.error?.code === "NOT_FOUND") return deletedChat;
    throw new CapabilityDenied("FORBIDDEN");
  }
  return data;
}
