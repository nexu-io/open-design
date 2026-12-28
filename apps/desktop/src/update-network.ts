import * as electron from "electron";
import { assetRedirect, MissingUpdateError, updateFeedUrl, type UpdateReader } from "@open-design/desktop-adapters";

export class UpdateTransportError extends Error {
  readonly kind: "date" | "proxy" | "certificate" | "offline" | "service" | "redirect";
  constructor(kind: UpdateTransportError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

function failure(code: string): UpdateTransportError {
  if (code === "net::ERR_CERT_DATE_INVALID") return new UpdateTransportError("date");
  if (/^net::ERR_(?:CERT_[A-Z_]+|SSL_[A-Z_]+|PROXY_CERTIFICATE_INVALID|BAD_SSL_CLIENT_AUTH_CERT)$/.test(code))
    return new UpdateTransportError("certificate");
  if (/^net::ERR_(?:PROXY_AUTH[A-Z_]*|PROXY_REQUIRES_AUTH|UNSUPPORTED_AUTH_SCHEME|INVALID_AUTH_CREDENTIALS)$/.test(code))
    return new UpdateTransportError("proxy");
  return new UpdateTransportError("offline");
}

// The reader receives a combined signal. Only the transfer timer supplies
// TimeoutError. Window teardown and the restart budget use ordinary aborts.
function abortReason(signal: AbortSignal): unknown {
  return signal.reason?.name === "TimeoutError" ? new UpdateTransportError("offline") : signal.reason;
}

// Chromium resolves system proxy/PAC settings. Use a private memory-only
// partition without Studio cookies, custom handlers or certificate overrides.
export const readUpdate: UpdateReader = async (url, signal, receive) => {
  if (signal.aborted) throw abortReason(signal);
  const session = electron.session.fromPartition("desktop-update", { cache: false });
  return new Promise<void>((resolve, reject) => {
    const request = electron.net.request({
      url, session, method: "GET", redirect: "manual", credentials: "omit", bypassCustomProtocolHandlers: true,
      headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" },
    });
    let done = false;
    let fallback: NodeJS.Timeout | undefined;
    function detach(): void {
      done = true;
      clearTimeout(fallback);
      session.webRequest.onErrorOccurred(null);
      signal.removeEventListener("abort", abort);
    }
    function finish(error?: unknown): void {
      if (done) return;
      detach();
      if (!arguments.length) return resolve();
      reject(error);
      request.abort();
    }
    function abort(): void { finish(abortReason(signal)); }
    signal.addEventListener("abort", abort, { once: true });
    // Requests in this partition are serialized. Chromium can deliver its
    // structured error code just after the generic stream error. Bound the
    // wait for failures that never reached the network stack.
    session.webRequest.onErrorOccurred(details => {
      if (details.url === url && details.error !== "net::ERR_ABORTED") finish(failure(details.error));
    });
    function disconnected(): void {
      if (!done) fallback ??= setTimeout(() => finish(new UpdateTransportError("offline")), 250);
    }
    request.on("error", disconnected);
    request.on("login", (info, cancel) => {
      finish(new UpdateTransportError(info.isProxy ? "proxy" : "service"));
      cancel();
    });
    request.on("redirect", (status, method, _url, headers) => {
      if (done) return;
      // GitHub v1 has one approved hop. Never forward the first request's
      // headers, and never grant a hop to the asset host or the v2 feed.
      const locations = headers?.location;
      if (status !== 302 || method !== "GET" || !url.startsWith(updateFeedUrl) || locations?.length !== 1) {
        return finish(new UpdateTransportError("redirect"));
      }
      let asset: URL;
      try { asset = assetRedirect(locations[0]); }
      catch { return finish(new UpdateTransportError("redirect")); }
      detach();
      request.abort();
      resolve(readUpdate(asset.href, signal, receive));
    });
    // ClientRequest.close can precede response in Electron. Only the
    // response stream can establish completion. Await disk backpressure.
    request.on("response", response => {
      response.on("error", disconnected);
      response.on("aborted", () => finish(new UpdateTransportError("offline")));
      if (done) return;
      if (response.statusCode === 404) return finish(new MissingUpdateError());
      if (response.statusCode !== 200) {
        return finish(new UpdateTransportError(response.statusCode === 407 ? "proxy" : "service"));
      }
      async function consume(): Promise<void> {
        // Electron's IncomingMessage is a Node Readable at runtime.
        for await (const chunk of response as unknown as AsyncIterable<Uint8Array>) {
          if (done) return;
          await receive(chunk);
        }
      }
      void consume().then(() => finish(), finish);
    });
    request.end();
  });
};
