import http from "node:http";
import https from "node:https";
import { redactSensitiveText } from "../redaction/redact.js";

export type HttpTransportFetch = (
  input: string,
  init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string | Uint8Array;
    readonly signal?: AbortSignal;
  },
) => Promise<{
  readonly status: number;
  readonly headers: { forEach(callback: (value: string, key: string) => void): void };
  readonly body?: ReadableStream<Uint8Array> | null | undefined;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

let defaultTransportFetch: HttpTransportFetch | null = null;

export function setDefaultHttpTransportFetch(fetchImpl: HttpTransportFetch | null): void {
  defaultTransportFetch = fetchImpl;
}

export function getDefaultHttpTransportFetch(): HttpTransportFetch | null {
  return defaultTransportFetch;
}

export interface HttpRequestOptions {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body?: string | Buffer | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly transportFetch?: HttpTransportFetch | undefined;
}

export interface HttpResponseResult {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export interface HttpJsonResult<T = unknown> {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly data: T | null;
  readonly rawText: string;
}

export interface SseEvent {
  readonly event: string;
  readonly data: string;
}

export class LocalAgentHttpError extends Error {
  public readonly code: "HTTP_NETWORK" | "HTTP_TIMEOUT" | "HTTP_ABORTED" | "HTTP_TOO_LARGE" | "HTTP_INVALID_URL";
  public readonly statusCode: number | null;

  public constructor(
    code: "HTTP_NETWORK" | "HTTP_TIMEOUT" | "HTTP_ABORTED" | "HTTP_TOO_LARGE" | "HTTP_INVALID_URL",
    message: string,
    statusCode: number | null = null,
  ) {
    super(redactSensitiveText(message));
    this.name = "LocalAgentHttpError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k.toLowerCase()] = v;
    else if (Array.isArray(v)) out[k.toLowerCase()] = v.join(", ");
  }
  return out;
}

function parseHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new LocalAgentHttpError("HTTP_INVALID_URL", "Invalid HTTP URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new LocalAgentHttpError("HTTP_INVALID_URL", `Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed;
}

export function httpRequest(options: HttpRequestOptions): Promise<HttpResponseResult> {
  const parsed = parseHttpUrl(options.url);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_BYTES;
  const bodyBuf =
    options.body === undefined
      ? undefined
      : typeof options.body === "string"
        ? Buffer.from(options.body, "utf8")
        : options.body;

  const effectiveTransportFetch = options.transportFetch ?? defaultTransportFetch;
  if (effectiveTransportFetch) {
    const transportFetch = effectiveTransportFetch;
    return (async (): Promise<HttpResponseResult> => {
      if (options.signal?.aborted) {
        throw new LocalAgentHttpError("HTTP_ABORTED", "Request aborted");
      }
      const timeoutController = new AbortController();
      const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
      const combined = options.signal
        ? AbortSignal.any([options.signal, timeoutController.signal])
        : timeoutController.signal;
      try {
        const res = await transportFetch(parsed.toString(), {
          method: options.method,
          ...(options.headers ? { headers: options.headers } : {}),
          ...(bodyBuf ? { body: new Uint8Array(bodyBuf.buffer, bodyBuf.byteOffset, bodyBuf.byteLength) } : {}),
          signal: combined,
        });
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > maxBytes) {
          throw new LocalAgentHttpError("HTTP_TOO_LARGE", `Response exceeded ${String(maxBytes)} bytes`);
        }
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        return {
          statusCode: res.status,
          headers,
          body: buf,
        };
      } catch (err) {
        if (err instanceof LocalAgentHttpError) throw err;
        if (options.signal?.aborted) {
          throw new LocalAgentHttpError("HTTP_ABORTED", "Request aborted");
        }
        if (timeoutController.signal.aborted) {
          throw new LocalAgentHttpError("HTTP_TIMEOUT", `Request timed out after ${String(timeoutMs)}ms`);
        }
        throw new LocalAgentHttpError("HTTP_NETWORK", err instanceof Error ? err.message : "Network request failed");
      } finally {
        clearTimeout(timer);
      }
    })();
  }

  const transport = parsed.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new LocalAgentHttpError("HTTP_ABORTED", "Request aborted"));
      return;
    }

    const reqHeaders: Record<string, string> = { ...options.headers };
    if (bodyBuf && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length")) {
      reqHeaders["content-length"] = String(bodyBuf.byteLength);
    }

    let settled = false;
    const finishError = (err: LocalAgentHttpError): void => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      reject(err);
    };

    const req = transport.request(
      parsed,
      {
        method: options.method,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          total += buf.byteLength;
          if (total > maxBytes) {
            req.destroy();
            finishError(new LocalAgentHttpError("HTTP_TOO_LARGE", `Response exceeded ${String(maxBytes)} bytes`));
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          options.signal?.removeEventListener("abort", onAbort);
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: normalizeHeaders(res.headers),
            body: Buffer.concat(chunks),
          });
        });
        res.on("error", (err) => {
          finishError(new LocalAgentHttpError("HTTP_NETWORK", err.message));
        });
      },
    );

    const onAbort = (): void => {
      req.destroy();
      finishError(new LocalAgentHttpError("HTTP_ABORTED", "Request aborted"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    req.on("timeout", () => {
      req.destroy();
      finishError(new LocalAgentHttpError("HTTP_TIMEOUT", `Request timed out after ${String(timeoutMs)}ms`));
    });
    req.on("error", (err) => {
      finishError(new LocalAgentHttpError("HTTP_NETWORK", err.message));
    });

    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export async function httpJson<T = unknown>(options: HttpRequestOptions): Promise<HttpJsonResult<T>> {
  const res = await httpRequest(options);
  const rawText = res.body.toString("utf8");
  let data: T | null = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      // fail-open: return rawText when endpoint responds with non-JSON error body
      data = null;
    }
  }
  return {
    statusCode: res.statusCode,
    headers: res.headers,
    data,
    rawText,
  };
}

export function httpStreamSse(
  options: HttpRequestOptions,
  onEvent: (event: SseEvent) => void,
): Promise<{ readonly statusCode: number; readonly headers: Readonly<Record<string, string>>; readonly rawErrorBody: string }> {
  const parsed = parseHttpUrl(options.url);
  const timeoutMs = options.timeoutMs ?? 180_000;
  const bodyBuf =
    options.body === undefined
      ? undefined
      : typeof options.body === "string"
        ? Buffer.from(options.body, "utf8")
        : options.body;

  const effectiveTransportFetch = options.transportFetch ?? defaultTransportFetch;
  if (effectiveTransportFetch) {
    const transportFetch = effectiveTransportFetch;
    return (async () => {
      if (options.signal?.aborted) {
        throw new LocalAgentHttpError("HTTP_ABORTED", "Stream request aborted");
      }
      const timeoutController = new AbortController();
      const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
      const combined = options.signal
        ? AbortSignal.any([options.signal, timeoutController.signal])
        : timeoutController.signal;
      try {
        const res = await transportFetch(parsed.toString(), {
          method: options.method,
          headers: { accept: "text/event-stream", ...options.headers },
          ...(bodyBuf ? { body: new Uint8Array(bodyBuf.buffer, bodyBuf.byteOffset, bodyBuf.byteLength) } : {}),
          signal: combined,
        });
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        if (res.status < 200 || res.status >= 300) {
          const rawErrorBody = Buffer.from(await res.arrayBuffer()).subarray(0, 65536).toString("utf8");
          return { statusCode: res.status, headers, rawErrorBody };
        }
        let buffer = "";
        let currentEvent = "message";
        let dataLines: string[] = [];
        const flushFrame = (): void => {
          if (dataLines.length === 0) {
            currentEvent = "message";
            return;
          }
          const payload = dataLines.join("\n");
          const evName = currentEvent;
          currentEvent = "message";
          dataLines = [];
          onEvent({ event: evName, data: payload });
        };
        const feedChunk = (chunkText: string): void => {
          buffer += chunkText;
          let idx = buffer.indexOf("\n");
          while (idx !== -1) {
            const line = buffer.slice(0, idx).replace(/\r$/, "");
            buffer = buffer.slice(idx + 1);
            if (line === "") {
              flushFrame();
            } else if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim() || "message";
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
            idx = buffer.indexOf("\n");
          }
        };
        if (res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) feedChunk(decoder.decode(value, { stream: true }));
          }
          const tail = decoder.decode();
          if (tail) feedChunk(tail);
        } else {
          feedChunk(Buffer.from(await res.arrayBuffer()).toString("utf8"));
        }
        if (buffer.trim().length > 0) {
          const line = buffer.replace(/\r$/, "");
          if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        flushFrame();
        return { statusCode: res.status, headers, rawErrorBody: "" };
      } catch (err) {
        if (err instanceof LocalAgentHttpError) throw err;
        if (options.signal?.aborted) {
          throw new LocalAgentHttpError("HTTP_ABORTED", "Stream request aborted");
        }
        if (timeoutController.signal.aborted) {
          throw new LocalAgentHttpError("HTTP_TIMEOUT", `Stream timed out after ${String(timeoutMs)}ms`);
        }
        throw new LocalAgentHttpError("HTTP_NETWORK", err instanceof Error ? err.message : "Stream request failed");
      } finally {
        clearTimeout(timer);
      }
    })();
  }

  const transport = parsed.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new LocalAgentHttpError("HTTP_ABORTED", "Stream request aborted"));
      return;
    }

    const reqHeaders: Record<string, string> = {
      accept: "text/event-stream",
      ...options.headers,
    };
    if (bodyBuf && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length")) {
      reqHeaders["content-length"] = String(bodyBuf.byteLength);
    }

    let settled = false;
    const finishError = (err: LocalAgentHttpError): void => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      reject(err);
    };

    const req = transport.request(
      parsed,
      {
        method: options.method,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const headers = normalizeHeaders(res.headers);
        if (statusCode < 200 || statusCode >= 300) {
          const chunks: Buffer[] = [];
          let total = 0;
          res.on("data", (c: Buffer | string) => {
            const buf = typeof c === "string" ? Buffer.from(c) : c;
            if (total < 65536) {
              chunks.push(buf);
              total += buf.byteLength;
            }
          });
          res.on("end", () => {
            if (settled) return;
            settled = true;
            options.signal?.removeEventListener("abort", onAbort);
            resolve({ statusCode, headers, rawErrorBody: Buffer.concat(chunks).toString("utf8") });
          });
          res.on("error", (err) => finishError(new LocalAgentHttpError("HTTP_NETWORK", err.message)));
          return;
        }

        let buffer = "";
        let currentEvent = "message";
        let dataLines: string[] = [];

        const flushFrame = (): void => {
          if (dataLines.length === 0) {
            currentEvent = "message";
            return;
          }
          const payload = dataLines.join("\n");
          const evName = currentEvent;
          currentEvent = "message";
          dataLines = [];
          onEvent({ event: evName, data: payload });
        };

        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
          let idx = buffer.indexOf("\n");
          while (idx !== -1) {
            const line = buffer.slice(0, idx).replace(/\r$/, "");
            buffer = buffer.slice(idx + 1);
            if (line === "") {
              flushFrame();
            } else if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim() || "message";
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
            idx = buffer.indexOf("\n");
          }
        });
        res.on("end", () => {
          if (buffer.trim().length > 0) {
            const line = buffer.replace(/\r$/, "");
            if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
          }
          flushFrame();
          if (settled) return;
          settled = true;
          options.signal?.removeEventListener("abort", onAbort);
          resolve({ statusCode, headers, rawErrorBody: "" });
        });
        res.on("error", (err) => finishError(new LocalAgentHttpError("HTTP_NETWORK", err.message)));
      },
    );

    const onAbort = (): void => {
      req.destroy();
      finishError(new LocalAgentHttpError("HTTP_ABORTED", "Stream request aborted"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    req.on("timeout", () => {
      req.destroy();
      finishError(new LocalAgentHttpError("HTTP_TIMEOUT", `Stream timed out after ${String(timeoutMs)}ms`));
    });
    req.on("error", (err) => finishError(new LocalAgentHttpError("HTTP_NETWORK", err.message)));

    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
