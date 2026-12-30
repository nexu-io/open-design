import { randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve } from "node:path";
import type { NormalizedAgentEvent } from "@open-design/bridge-contract";
import { LocalAgentRuntime, resolveSafeFilePath } from "@open-design/desktop-adapters";
import { stagingStudioOrigin } from "./local-agent-origins.js";
import type { DesktopShellRuntime } from "./main.js";

export const LOCAL_AGENT_DAEMON_PROTOCOL = "local-agent-daemon-v1";
const NONCE_TTL_MS = 30_000;
const MAX_RPC_BODY_BYTES = 2 * 1024 * 1024;
const ALLOWED_PRODUCTION_ORIGINS = new Set(["https://open-design.ai", "https://apps.open-design.ai"]);

// Passive binary media MIME allowlist only (never HTML/JS/SVG).
const MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

interface PendingNonce {
  readonly origin: string;
  readonly expiresAtMs: number;
}

interface ActiveSessionToken {
  readonly origin: string;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

export function isAllowedStudioOrigin(rawOrigin: string | undefined, allowLoopbackDev: boolean): boolean {
  if (!rawOrigin) return false;
  if (ALLOWED_PRODUCTION_ORIGINS.has(rawOrigin)) return true;
  if (!allowLoopbackDev) return false;
  if (stagingStudioOrigin() === rawOrigin) return true;
  try {
    const parsed = new URL(rawOrigin);
    return (
      parsed.origin === rawOrigin &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    // fail-open: reject malformed origin headers
    return false;
  }
}

function decodeMediaPath(rawRelPath: string): { readonly sessionId: string; readonly relativeFile: string } | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawRelPath);
  } catch {
    // fail-open: reject malformed percent-encoded paths
    return null;
  }
  if (!decoded || decoded.startsWith("/") || decoded.includes("\0")) return null;
  const segments = decoded.split("/");
  const sessionId = segments.shift() ?? "";
  if (!sessionId || sessionId === "." || sessionId === ".." || sessionId === "shared" || sessionId.includes("\\")) {
    return null;
  }
  if (segments.length === 0) return null;
  for (const segment of segments) {
    if (!segment || segment === "." || segment === ".." || segment.includes("\\")) return null;
  }
  return { sessionId, relativeFile: segments.join("/") };
}

function safeResolveUnder(rootDir: string, relativeFile: string): string | null {
  try {
    const canonicalRoot = realpathSync(rootDir);
    return resolveSafeFilePath(resolve(canonicalRoot, relativeFile), canonicalRoot);
  } catch {
    // fail-open: deny missing or escaping paths
    return null;
  }
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        req.destroy();
        rejectBody(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new Error("Invalid JSON body"));
      }
    });
    req.on("error", rejectBody);
  });
}

function writeJson(res: ServerResponse, status: number, payload: unknown, origin?: string): void {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers["vary"] = "Origin";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

export interface LoopbackDaemonServerOptions {
  readonly runtime: LocalAgentRuntime;
  readonly shellRuntime: DesktopShellRuntime;
  readonly allowLoopbackDevOrigins: boolean;
}

export interface LoopbackDaemonServer {
  start(): Promise<number>;
  stop(): Promise<void>;
  getPort(): number | null;
  mintNonce(origin: string): { readonly port: number; readonly nonce: string } | null;
  broadcast(event: NormalizedAgentEvent): void;
  revokeAllSessions(): void;
}

/**
 * Pure Node loopback HTTP + SSE daemon that connects verified Studio pages to the
 * desktop Local Agent runtime using single-use nonces and per-origin session tokens.
 */
export function createLoopbackLocalAgentServer(options: LoopbackDaemonServerOptions): LoopbackDaemonServer {
  const { runtime, shellRuntime, allowLoopbackDevOrigins } = options;
  const nonces = new Map<string, PendingNonce>();
  const sessions = new Map<string, ActiveSessionToken>();
  const sseClients = new Set<ServerResponse>();
  let server: http.Server | null = null;
  let boundPort: number | null = null;
  let heartbeatTimer: NodeJS.Timeout | null = null;

  function pruneExpiredNonces(): void {
    const now = Date.now();
    for (const [key, value] of nonces) {
      if (value.expiresAtMs <= now) nonces.delete(key);
    }
  }

  function matchSessionToken(tokenHeader: string | undefined, origin: string): boolean {
    if (!tokenHeader) return false;
    for (const [storedToken, meta] of sessions) {
      if (meta.origin === origin && constantTimeEquals(tokenHeader, storedToken)) {
        return true;
      }
    }
    return false;
  }

  function consumeNonce(rawNonce: string, origin: string): boolean {
    pruneExpiredNonces();
    for (const [storedNonce, meta] of nonces) {
      if (constantTimeEquals(rawNonce, storedNonce)) {
        nonces.delete(storedNonce);
        return meta.origin === origin && meta.expiresAtMs > Date.now();
      }
    }
    return false;
  }

  function handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const expectedHost = boundPort ? `127.0.0.1:${String(boundPort)}` : "";
    if (!expectedHost || req.headers.host !== expectedHost) {
      writeJson(res, 403, { ok: false, error: { code: "FORBIDDEN", message: "Invalid Host header" } });
      return;
    }

    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    if (!isAllowedStudioOrigin(origin, allowLoopbackDevOrigins) || !origin) {
      writeJson(res, 403, { ok: false, error: { code: "ORIGIN_DENIED", message: "Origin not allowed" } });
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "Content-Type, X-OD-Local-Agent-Token",
        "access-control-max-age": "600",
        "vary": "Origin",
      });
      res.end();
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(req.url ?? "/", `http://${expectedHost}`);
    } catch {
      // fail-open: reject malformed HTTP request target cleanly
      writeJson(res, 400, { ok: false, error: { code: "INVALID_INPUT", message: "Invalid request URL" } }, origin);
      return;
    }

    if (parsed.pathname === "/v1/health" && req.method === "GET") {
      writeJson(res, 200, { ok: true, protocolVersion: LOCAL_AGENT_DAEMON_PROTOCOL }, origin);
      return;
    }

    if (parsed.pathname === "/v1/handshake" && req.method === "POST") {
      void readJsonBody(req, 4096)
        .then((body) => {
          const nonce =
            body && typeof body === "object" && !Array.isArray(body) && typeof (body as Record<string, unknown>).nonce === "string"
              ? ((body as Record<string, unknown>).nonce as string).trim()
              : "";
          if (!nonce || !consumeNonce(nonce, origin)) {
            writeJson(res, 401, { ok: false, error: { code: "UNAUTHORIZED", message: "Invalid or expired handshake nonce" } }, origin);
            return;
          }
          const sessionToken = randomBytes(32).toString("hex");
          sessions.set(sessionToken, { origin });
          if (sessions.size > 32) {
            const oldest = sessions.keys().next().value;
            if (oldest) sessions.delete(oldest);
          }
          writeJson(
            res,
            200,
            {
              ok: true,
              protocolVersion: LOCAL_AGENT_DAEMON_PROTOCOL,
              sessionToken,
            },
            origin,
          );
        })
        .catch(() => {
          writeJson(res, 400, { ok: false, error: { code: "INVALID_INPUT", message: "Malformed handshake payload" } }, origin);
        });
      return;
    }

    const tokenHeader =
      typeof req.headers["x-od-local-agent-token"] === "string"
        ? req.headers["x-od-local-agent-token"].trim()
        : undefined;
    if (!matchSessionToken(tokenHeader, origin)) {
      writeJson(res, 401, { ok: false, error: { code: "UNAUTHORIZED", message: "Unauthorized local agent request" } }, origin);
      return;
    }

    if (parsed.pathname === "/v1/events" && req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-store",
        connection: "keep-alive",
        "access-control-allow-origin": origin,
        vary: "Origin",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    if (parsed.pathname.startsWith("/v1/media/") && req.method === "GET") {
      const relPath = parsed.pathname.slice("/v1/media/".length);
      const mediaPath = decodeMediaPath(relPath);
      // Enforce per-account ownership: session media directories must belong to the active account.
      if (!mediaPath || !runtime.getSessionDetail(mediaPath.sessionId)) {
        writeJson(res, 403, { ok: false, error: { code: "FORBIDDEN", message: "Forbidden media path" } }, origin);
        return;
      }
      const filePath = safeResolveUnder(
        resolve(runtime.getMediaRootDir(), mediaPath.sessionId),
        mediaPath.relativeFile,
      );
      if (!filePath) {
        writeJson(res, 403, { ok: false, error: { code: "FORBIDDEN", message: "Forbidden media path" } }, origin);
        return;
      }
      const contentType = MEDIA_MIME_BY_EXT[extname(filePath).toLowerCase()];
      if (!contentType) {
        writeJson(res, 415, { ok: false, error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported media type" } }, origin);
        return;
      }
      void (async () => {
        try {
          const info = await stat(filePath);
          if (!info.isFile()) {
            writeJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Media not found" } }, origin);
            return;
          }
          const bytes = await readFile(filePath);
          res.writeHead(200, {
            "content-type": contentType,
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "access-control-allow-origin": origin,
            vary: "Origin",
          });
          res.end(bytes);
        } catch {
          writeJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Media not found" } }, origin);
        }
      })();
      return;
    }

    if (parsed.pathname === "/v1/rpc" && req.method === "POST") {
      void readJsonBody(req, MAX_RPC_BODY_BYTES)
        .then(async (rawBody) => {
          const body =
            rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
              ? (rawBody as { capability?: unknown; input?: unknown })
              : {};
          const capabilityName = typeof body.capability === "string" ? body.capability : "";
          if (!capabilityName.startsWith("localAgent.")) {
            writeJson(
              res,
              403,
              { ok: false, error: { code: "FORBIDDEN", message: "Capability not permitted on local agent daemon" } },
              origin,
            );
            return;
          }
          const state = shellRuntime.getState();
          const reply = await shellRuntime.transport.dispatch(
            capabilityName,
            {
              caller: {
                kind: "web-frame",
                viewRole: "local-agent-workbench",
                frameToken: `loopback:${origin}`,
                docGeneration: 1,
              },
              origin: "od-local://workbench",
              pathname: "/index.html",
              edgePrivilegeHeader: "local-workbench-v1",
              accountId: state.session.activeAccountId,
              workspaceId: null,
              isPrivilegedView: true,
              isMainFrame: true,
              safeMode: state.boot.safeModeActive,
              sessionPhase: state.session.phase,
              rawInput: body.input ?? {},
              monotonicNowMs: Math.round(performance.now()),
            },
            {
              source: shellRuntime.policy.source,
              privilegedDocuments: shellRuntime.policy.privilegedDocuments,
              effectivePolicyDigest: shellRuntime.policy.effectivePolicyDigest,
            },
          );
          writeJson(res, 200, reply, origin);
        })
        .catch((err) => {
          writeJson(
            res,
            400,
            { ok: false, error: { code: "INVALID_INPUT", message: err instanceof Error ? err.message : "Invalid RPC request" } },
            origin,
          );
        });
      return;
    }

    writeJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Unknown daemon route" } }, origin);
  }

  return {
    async start(): Promise<number> {
      if (boundPort !== null) return boundPort;
      const srv = http.createServer(handleRequest);
      await new Promise<void>((resolveListen, rejectListen) => {
        srv.once("error", rejectListen);
        srv.listen(0, "127.0.0.1", () => resolveListen());
      });
      const address = srv.address() as AddressInfo | null;
      if (!address) {
        srv.close();
        throw new Error("Failed to bind local agent loopback daemon");
      }
      server = srv;
      boundPort = address.port;
      heartbeatTimer = setInterval(() => {
        for (const client of sseClients) {
          try {
            client.write(": ping\n\n");
          } catch {
            sseClients.delete(client);
          }
        }
      }, 20_000);
      heartbeatTimer.unref();
      return boundPort;
    },

    async stop(): Promise<void> {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // fail-open: ignore already closed SSE response during daemon shutdown
        }
      }
      sseClients.clear();
      nonces.clear();
      sessions.clear();
      const srv = server;
      server = null;
      boundPort = null;
      if (srv) {
        await new Promise<void>((resolveClose) => srv.close(() => resolveClose()));
      }
    },

    getPort: () => boundPort,

    mintNonce(origin: string): { readonly port: number; readonly nonce: string } | null {
      if (boundPort === null || !isAllowedStudioOrigin(origin, allowLoopbackDevOrigins)) return null;
      pruneExpiredNonces();
      const nonce = randomBytes(24).toString("hex");
      nonces.set(nonce, { origin, expiresAtMs: Date.now() + NONCE_TTL_MS });
      return { port: boundPort, nonce };
    },

    broadcast(event: NormalizedAgentEvent): void {
      const frame = `data: ${JSON.stringify(event)}\n\n`;
      for (const client of sseClients) {
        try {
          client.write(frame);
        } catch {
          sseClients.delete(client);
        }
      }
    },

    revokeAllSessions(): void {
      nonces.clear();
      sessions.clear();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // fail-open: ignore already closed SSE response during session revocation
        }
      }
      sseClients.clear();
    },
  };
}
