import * as electron from "electron";
import type { UpdateReader } from "@open-design/desktop-adapters";

export class UpdateTransportError extends Error {
  readonly kind: "proxy" | "certificate" | "offline" | "redirect";
  constructor(kind: UpdateTransportError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

function failure(error: Error): UpdateTransportError {
  if (/ERR_(?:CERT_|SSL_|PROXY_CERTIFICATE_INVALID|BAD_SSL_CLIENT_AUTH_CERT)/.test(error.message))
    return new UpdateTransportError("certificate");
  if (/ERR_(?:PROXY_AUTH|PROXY_REQUIRES_AUTH|UNSUPPORTED_AUTH_SCHEME|INVALID_AUTH_CREDENTIALS)/.test(error.message))
    return new UpdateTransportError("proxy");
  return new UpdateTransportError("offline");
}

// Chromium resolves system proxy/PAC settings. Use a private memory-only
// partition without Studio cookies, custom handlers or certificate overrides.
export const readUpdate: UpdateReader = async (url, signal, receive) => {
  signal.throwIfAborted();
  const session = electron.session.fromPartition("desktop-update", { cache: false });
  return new Promise<void>((resolve, reject) => {
    const request = electron.net.request({
      url, session, method: "GET", redirect: "manual", credentials: "omit", bypassCustomProtocolHandlers: true,
      headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" },
    });
    let done = false;
    function finish(error?: unknown): void {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", abort);
      if (!error) return resolve();
      reject(error);
      request.abort();
    }
    function abort(): void { finish(signal.reason); }
    signal.addEventListener("abort", abort, { once: true });
    request.on("error", error => finish(failure(error)));
    request.on("close", () => finish(new UpdateTransportError("offline")));
    request.on("login", (info, cancel) => {
      finish(new UpdateTransportError(info.isProxy ? "proxy" : "offline"));
      cancel();
    });
    request.on("redirect", () => finish(new UpdateTransportError("redirect")));
    request.on("response", response => {
      response.on("error", error => finish(failure(error)));
      response.on("aborted", () => finish(new UpdateTransportError("offline")));
      if (response.statusCode !== 200) {
        return finish(new UpdateTransportError(response.statusCode === 407 ? "proxy" : "offline"));
      }
      response.on("end", () => finish());
      response.on("data", chunk => {
        if (done) return;
        try { receive(chunk); } catch (error) { finish(error); }
      });
    });
    request.end();
  });
};
