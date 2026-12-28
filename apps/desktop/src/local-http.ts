import { CapabilityDenied } from "./ipc-transport.js";
import { request } from "node:https";
import type { IncomingMessage } from "node:http";

// Node HTTPS does not follow redirects, access the Chromium cache, run
// service workers or attach ambient cookies. Never include response text
// or headers in exceptions that could reach crash reporting.
function jsonRequest(
  url: string, headers: Record<string, string>, signal: AbortSignal, method: string, body?: object,
): Promise<IncomingMessage> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const req = request(url, { method, signal, headers: { ...headers, "Cache-Control": "no-store" } });
    req.on("error", () => reject(Error("Studio network error")));
    req.once("response", response => {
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
  url: string, headers: Record<string, string>, signal: AbortSignal, body?: object,
): Promise<unknown> {
  const response = await jsonRequest(url, { ...headers, "Content-Type": "application/json" }, signal, body ? "POST" : "GET", body);
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.length;
    if (length > 8_000_000) throw Error("Studio response too large");
    chunks.push(chunk);
  }
  return length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}
