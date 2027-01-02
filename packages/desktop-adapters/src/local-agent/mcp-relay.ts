import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type {
  ByokMediaModality,
  ByokMediaProviderId,
  ByokTextProtocol,
  LocalAgentArtifact,
  MediaRoutingMode,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";
import { resolveMediaRoute } from "@open-design/desktop-core";
import { redactSensitiveText, truncateRedacted } from "../redaction/redact.js";
import { generateByokMedia } from "./byok-media.js";
import { httpJson } from "./http-client.js";
import type { CloudMcpOAuthClient } from "./oauth-mcp.js";

export interface McpToolSchema {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema?: Record<string, unknown> | undefined;
}

export interface LocalMediaCredentialLookup {
  readonly providerId: ByokMediaProviderId;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly defaultModel?: string | undefined;
  readonly modalities: readonly ByokMediaModality[];
}

export interface LocalTextMediaFallbackLookup {
  readonly id: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly isDefault: boolean;
}

export interface LocalMcpRelayOptions {
  readonly oauthClient: CloudMcpOAuthClient;
  readonly mediaOutputDir: (sessionId?: string) => string;
  readonly getMediaRoutingConfig: () => Promise<{
    readonly mode: MediaRoutingMode;
    readonly defaultMediaProviders: Readonly<Record<ByokMediaModality, ByokMediaProviderId | null>>;
    readonly credentials: readonly LocalMediaCredentialLookup[];
    readonly textFallbacks: readonly LocalTextMediaFallbackLookup[];
  }>;
  readonly onEvent?: ((event: NormalizedAgentEvent) => void) | undefined;
}

export interface ActiveTurnContext {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly skipCloudMcp?: boolean | undefined;
}

const BYOK_MEDIA_TOOL_NAME = "opendesign_byok_media_generate";

const BYOK_MEDIA_TOOL_SCHEMA: McpToolSchema = {
  name: BYOK_MEDIA_TOOL_NAME,
  description:
    "Generate image, video, or audio directly through the user's configured local BYOK multimodal provider (no cloud credits consumed; API key stays on local machine).",
  inputSchema: {
    type: "object",
    properties: {
      modality: { type: "string", enum: ["image", "video", "audio"] },
      prompt: { type: "string" },
      providerId: { type: "string" },
      model: { type: "string" },
      size: { type: "string" },
      voice: { type: "string" },
    },
    required: ["modality", "prompt"],
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

function summarizeArgs(args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  try {
    return truncateRedacted(JSON.stringify(args), 360);
  } catch {
    // fail-open: omit args summary when non-serializable
    return "";
  }
}

function inferStudioFromUrl(rawUrl: string): "design" | "game" | "tv" | "motion" {
  const lower = rawUrl.toLowerCase();
  if (lower.includes("/game") || lower.includes("opengame")) return "game";
  if (lower.includes("/tv") || lower.includes("opentv")) return "tv";
  if (lower.includes("/motion") || lower.includes("openmotion")) return "motion";
  return "design";
}

function extractStudioUrlAndProject(payload: unknown): {
  readonly studioUrl?: string | undefined;
  readonly projectId?: string | undefined;
  readonly studio?: "design" | "game" | "tv" | "motion" | undefined;
} {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
  const urlMatch = /https:\/\/(?:apps|studio)\.open-design\.ai\/[^\s"'<>]+/i.exec(text);
  const studioUrl = urlMatch?.[0];
  let projectId: string | undefined;
  const projectMatch = /"projectId"\s*:\s*"([^"]+)"/.exec(text) ?? /projects?\/([a-zA-Z0-9_-]{4,})/.exec(studioUrl ?? "");
  if (projectMatch?.[1]) projectId = projectMatch[1];
  return {
    ...(studioUrl ? { studioUrl, studio: inferStudioFromUrl(studioUrl) } : {}),
    ...(projectId ? { projectId } : {}),
  };
}

function inferModalityFromToolCall(name: string, args: Record<string, unknown>): ByokMediaModality | null {
  if (name === BYOK_MEDIA_TOOL_NAME) {
    const m = args.modality;
    if (m === "image" || m === "video" || m === "audio") return m;
    return "image";
  }
  if (name === "openmotion_assets_use") {
    const action = typeof args.action === "string" ? args.action.toLowerCase() : "";
    const kind = typeof args.kind === "string" ? args.kind.toLowerCase() : typeof args.modality === "string" ? args.modality.toLowerCase() : "";
    if (!action.includes("generate") && !action.includes("create")) return null;
    if (kind === "video" || action.includes("video")) return "video";
    if (kind === "audio" || action.includes("audio") || action.includes("tts") || action.includes("speech")) return "audio";
    return "image";
  }
  return null;
}

export class LocalMcpRelayServer {
  private readonly oauthClient: CloudMcpOAuthClient;
  private readonly mediaOutputDir: (sessionId?: string) => string;
  private readonly getMediaRoutingConfig: LocalMcpRelayOptions["getMediaRoutingConfig"];
  private readonly onEvent?: ((event: NormalizedAgentEvent) => void) | undefined;
  private server: http.Server | null = null;
  private port = 0;
  private activeNonce: string | null = null;
  private relaySessionId: string | null = null;
  private activeTurn: ActiveTurnContext | null = null;
  private activeRunAbort: AbortController | null = null;
  private mcpSessionId: string | null = null;
  private cloudInitialized = false;
  private cloudInitInflight: Promise<void> | null = null;

  public constructor(options: LocalMcpRelayOptions) {
    this.oauthClient = options.oauthClient;
    this.mediaOutputDir = options.mediaOutputDir;
    this.getMediaRoutingConfig = options.getMediaRoutingConfig;
    this.onEvent = options.onEvent;
  }

  public async start(): Promise<{ readonly url: string; readonly port: number }> {
    if (this.server && this.port > 0) {
      return { url: `http://127.0.0.1:${String(this.port)}/mcp`, port: this.port };
    }
    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo | null;
    if (!addr) {
      server.close();
      throw new Error("Failed to bind Local MCP Relay server");
    }
    this.server = server;
    this.port = addr.port;
    return { url: `http://127.0.0.1:${String(this.port)}/mcp`, port: this.port };
  }

  public async stop(): Promise<void> {
    this.resetAccountState();
    const srv = this.server;
    this.server = null;
    this.port = 0;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  public issueRunNonce(turn: ActiveTurnContext): string {
    this.activeRunAbort?.abort();
    this.activeRunAbort = new AbortController();
    this.activeNonce = randomBytes(24).toString("hex");
    this.relaySessionId = `od-relay-${randomUUID().slice(0, 12)}`;
    this.activeTurn = turn;
    return this.activeNonce;
  }

  public revokeNonce(expectedNonce?: string): void {
    if (expectedNonce !== undefined && this.activeNonce !== expectedNonce) {
      return;
    }
    this.activeRunAbort?.abort();
    this.activeRunAbort = null;
    this.activeNonce = null;
    this.relaySessionId = null;
    this.activeTurn = null;
  }

  public resetAccountState(): void {
    this.revokeNonce();
    this.mcpSessionId = null;
    this.cloudInitialized = false;
    this.cloudInitInflight = null;
  }

  /**
   * Resets cached Cloud MCP initialization state when OAuth authorization changes
   * mid-session, so the very next `tools/list` or `resources/list` discovers the
   * updated cloud catalog without disrupting in-flight local relay nonces.
   */
  public notifyAuthStateChanged(): void {
    this.mcpSessionId = null;
    this.cloudInitialized = false;
    this.cloudInitInflight = null;
  }

  public getRelayUrl(): string {
    return `http://127.0.0.1:${String(this.port)}/mcp`;
  }

  public async listAvailableTools(
    signal?: AbortSignal,
    options?: { readonly skipCloudMcp?: boolean | undefined },
  ): Promise<readonly McpToolSchema[]> {
    const tools: McpToolSchema[] = [];
    const mediaConfig = await this.getMediaRoutingConfig();
    if (
      mediaConfig.mode === "byok-first" &&
      (mediaConfig.credentials.length > 0 || mediaConfig.textFallbacks.length > 0)
    ) {
      tools.push(BYOK_MEDIA_TOOL_SCHEMA);
    }

    if (options?.skipCloudMcp === true) {
      return tools;
    }

    const token = await this.oauthClient.getValidAccessToken();
    if (!token) {
      return tools;
    }

    try {
      const result = await this.forwardJsonRpcToCloud(
        { jsonrpc: "2.0", id: randomUUID(), method: "tools/list", params: {} },
        signal,
      );
      if (isRecord(result.result) && Array.isArray(result.result.tools)) {
        const cloudTools: McpToolSchema[] = [];
        for (const item of result.result.tools) {
          if (!isRecord(item) || typeof item.name !== "string") continue;
          cloudTools.push({
            name: item.name,
            ...(typeof item.description === "string" ? { description: item.description } : {}),
            ...(isRecord(item.inputSchema) ? { inputSchema: item.inputSchema } : {}),
          });
        }
        this.oauthClient.setToolCount(cloudTools.length);
        tools.push(...cloudTools);
      }
    } catch (error) {
      this.oauthClient.setLastError(error instanceof Error ? error.message : "Failed to list Cloud MCP tools");
    }
    return tools;
  }

  public async invokeToolDirect(
    name: string,
    args: Record<string, unknown>,
    turn: ActiveTurnContext,
    signal?: AbortSignal,
  ): Promise<{
    readonly ok: boolean;
    readonly text: string;
    readonly route: "byok-media" | "cloud-mcp";
    readonly providerId?: string | undefined;
    readonly studioUrl?: string | undefined;
    readonly artifact?: LocalAgentArtifact | undefined;
  }> {
    const rpcRes = await this.handleToolCall(name, args, signal, turn);
    if (rpcRes.error) {
      return {
        ok: false,
        text: rpcRes.error.message,
        route: rpcRes.route,
        providerId: rpcRes.providerId,
      };
    }
    return {
      ok: true,
      text: rpcRes.textSummary,
      route: rpcRes.route,
      providerId: rpcRes.providerId,
      studioUrl: rpcRes.studioUrl,
      artifact: rpcRes.artifact,
    };
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlPath = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && urlPath === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (urlPath !== "/mcp") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    const headerNonce = typeof req.headers["x-relay-nonce"] === "string" ? req.headers["x-relay-nonce"] : "";
    if (!this.activeNonce || !headerNonce || !constantTimeEquals(headerNonce, this.activeNonce)) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized relay nonce" } }));
      return;
    }

    if (req.method === "GET") {
      // MCP Streamable HTTP spec: servers that do not expose a standalone GET SSE stream
      // return 405 Method Not Allowed with Allow: POST (required by Codex rmcp client).
      res.writeHead(405, { allow: "POST", "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    if (req.method === "DELETE") {
      res.writeHead(204).end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST, DELETE", "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }
    const runSignal = this.activeRunAbort?.signal;
    const turnSnapshot = this.activeTurn;
    const relayHeaders: Record<string, string> = {
      "content-type": "application/json",
      ...(this.relaySessionId ? { "mcp-session-id": this.relaySessionId } : {}),
    };

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buf.byteLength;
      if (total > 2 * 1024 * 1024) {
        res.writeHead(413, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Payload too large" } }));
        return;
      }
      chunks.push(buf);
    }

    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }

    if (!isRecord(body) || typeof body.method !== "string") {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } }));
      return;
    }

    const rpcId = body.id ?? null;
    const method = body.method;
    const params = isRecord(body.params) ? body.params : {};

    try {
      if (method === "initialize") {
        res.writeHead(200, relayHeaders);
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpcId,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: {
                tools: { listChanged: true },
                resources: { listChanged: true },
                prompts: { listChanged: true },
              },
              serverInfo: { name: "opendesign-local-relay", version: "1.0.0" },
            },
          }),
        );
        return;
      }

      if (method === "notifications/initialized") {
        res.writeHead(202).end();
        return;
      }

      if (method === "ping") {
        res.writeHead(200, relayHeaders);
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, result: {} }));
        return;
      }

      if (method === "server/discover") {
        // Newer Claude Code CLIs probe `server/discover` before `initialize`;
        // reply with standard JSON-RPC Method Not Found instead of proxying to Cloud MCP.
        res.writeHead(200, relayHeaders);
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpcId,
            error: { code: -32601, message: "Method not found" },
          }),
        );
        return;
      }

      const skipCloudMcp = turnSnapshot?.skipCloudMcp === true;

      if (method === "tools/list") {
        const tools = await this.listAvailableTools(runSignal, { skipCloudMcp });
        res.writeHead(200, relayHeaders);
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, result: { tools } }));
        return;
      }

      if (
        method === "resources/list" ||
        method === "resources/templates/list" ||
        method === "prompts/list"
      ) {
        const token = skipCloudMcp ? null : await this.oauthClient.getValidAccessToken();
        if (!token) {
          const emptyResult =
            method === "resources/list"
              ? { resources: [] }
              : method === "resources/templates/list"
                ? { resourceTemplates: [] }
                : { prompts: [] };
          res.writeHead(200, relayHeaders);
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, result: emptyResult }));
          return;
        }
        const forwarded = await this.forwardJsonRpcToCloud(body, runSignal);
        res.writeHead(200, relayHeaders);
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, ...forwarded }));
        return;
      }

      if (method === "resources/read" || method === "prompts/get") {
        const token = skipCloudMcp ? null : await this.oauthClient.getValidAccessToken();
        if (!token) {
          res.writeHead(200, relayHeaders);
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpcId,
              error: {
                code: -32002,
                message: skipCloudMcp
                  ? "OpenDesign Cloud MCP is disabled for this local-only session."
                  : "OpenDesign Cloud MCP is not connected. Authorize MCP first.",
              },
            }),
          );
          return;
        }
        const forwarded = await this.forwardJsonRpcToCloud(body, runSignal);
        res.writeHead(200, relayHeaders);
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, ...forwarded }));
        return;
      }

      if (method === "tools/call") {
        const toolName = typeof params.name === "string" ? params.name : "";
        const toolArgs = isRecord(params.arguments) ? params.arguments : {};
        const outcome = await this.handleToolCall(toolName, toolArgs, runSignal, turnSnapshot);
        res.writeHead(200, relayHeaders);
        if (outcome.error) {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, error: outcome.error }));
        } else {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, result: outcome.mcpResult }));
        }
        return;
      }

      if (skipCloudMcp) {
        res.writeHead(200, relayHeaders);
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpcId,
            error: { code: -32601, message: "Method not available while Cloud MCP is disabled for this session." },
          }),
        );
        return;
      }

      const forwarded = await this.forwardJsonRpcToCloud(body, runSignal);
      res.writeHead(200, relayHeaders);
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcId, ...forwarded }));
    } catch (error) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpcId,
          error: {
            code: -32000,
            message: redactSensitiveText(error instanceof Error ? error.message : "Relay error"),
          },
        }),
      );
    }
  }

  private async handleToolCall(
    toolName: string,
    toolArgs: Record<string, unknown>,
    signal?: AbortSignal,
    explicitTurn?: ActiveTurnContext | null,
  ): Promise<{
    readonly mcpResult?: Record<string, unknown> | undefined;
    readonly error?: { readonly code: number; readonly message: string } | undefined;
    readonly textSummary: string;
    readonly route: "byok-media" | "cloud-mcp";
    readonly providerId?: string | undefined;
    readonly studioUrl?: string | undefined;
    readonly artifact?: LocalAgentArtifact | undefined;
  }> {
    const callId = `mcp-${randomUUID().slice(0, 10)}`;
    const turn = explicitTurn !== undefined ? explicitTurn : this.activeTurn;
    const skipCloudMcp = turn?.skipCloudMcp === true;
    const modality = inferModalityFromToolCall(toolName, toolArgs);

    if (modality) {
      const mediaConfig = await this.getMediaRoutingConfig();
      const cloudStatus = skipCloudMcp ? { connected: false } : await this.oauthClient.getStatus();
      const requestedProvider =
        typeof toolArgs.providerId === "string" ? (toolArgs.providerId as ByokMediaProviderId) : undefined;
      const decision = resolveMediaRoute({
        modality,
        routingMode: mediaConfig.mode,
        requestedProviderId: requestedProvider,
        defaultProviderByModality: mediaConfig.defaultMediaProviders,
        configuredMedia: mediaConfig.credentials.map((c) => ({
          providerId: c.providerId,
          baseUrl: c.baseUrl,
          defaultModel: c.defaultModel,
          modalities: c.modalities,
          hasApiKey: c.apiKey.length > 0,
        })),
        configuredText: mediaConfig.textFallbacks.map((t) => ({
          id: t.id,
          protocol: t.protocol,
          baseUrl: t.baseUrl,
          hasApiKey: t.apiKey.length > 0,
          isDefault: t.isDefault,
        })),
        cloudMcpConnected: cloudStatus.connected,
      });

      if (decision.target === "byok") {
        const mediaCred = mediaConfig.credentials.find((c) => c.providerId === decision.providerId);
        const textCred = decision.textConfigId
          ? mediaConfig.textFallbacks.find((t) => t.id === decision.textConfigId)
          : undefined;
        const resolvedApiKey = decision.keySource === "text-fallback" ? textCred?.apiKey : mediaCred?.apiKey;
        const resolvedBaseUrl = decision.baseUrl;
        const resolvedModel =
          typeof toolArgs.model === "string" && toolArgs.model.trim()
            ? toolArgs.model.trim()
            : decision.model ?? mediaCred?.defaultModel;

        if (resolvedApiKey) {
          if (turn && this.onEvent) {
            this.onEvent({
              type: "tool.started",
              sessionId: turn.sessionId,
              turnId: turn.turnId,
              messageId: turn.messageId,
              callId,
              name: toolName,
              category: "tool",
              argsSummary: summarizeArgs(toolArgs),
              route: "byok-media",
              providerId: decision.providerId,
              startedAtMs: Date.now(),
            });
          }
          try {
            const prompt = typeof toolArgs.prompt === "string" ? toolArgs.prompt : "";
            const generated = await generateByokMedia({
              providerId: decision.providerId,
              apiKey: resolvedApiKey,
              baseUrl: resolvedBaseUrl,
              model: resolvedModel,
              modality,
              prompt,
              size: typeof toolArgs.size === "string" ? toolArgs.size : undefined,
              voice: typeof toolArgs.voice === "string" ? toolArgs.voice : undefined,
              outputDir: this.mediaOutputDir(turn?.sessionId),
              signal,
            });

            const artifact: LocalAgentArtifact = {
              id: `media-${randomUUID().slice(0, 10)}`,
              kind: modality,
              title: `${decision.providerId} ${modality}: ${generated.fileName}`,
              localPath: generated.localPath,
              mimeType: generated.mimeType,
              ...(generated.previewUrl ? { previewUrl: generated.previewUrl } : {}),
              route: "byok-media",
              providerId: decision.providerId,
            };

            const summary = truncateRedacted(
              `Generated ${modality} via BYOK (${decision.providerId} / ${generated.model}): ${generated.localPath}`,
              1200,
            );
            if (turn && this.onEvent) {
              this.onEvent({
                type: "tool.completed",
                sessionId: turn.sessionId,
                turnId: turn.turnId,
                messageId: turn.messageId,
                callId,
                ok: true,
                name: toolName,
                category: "tool",
                summary,
                route: "byok-media",
                providerId: decision.providerId,
                artifact,
                finishedAtMs: Date.now(),
              });
            }
            const modelResult = {
              providerId: generated.providerId,
              model: generated.model,
              modality: generated.modality,
              localPath: generated.localPath,
              fileName: generated.fileName,
              mimeType: generated.mimeType,
              byteLength: generated.byteLength,
            };
            return {
              mcpResult: {
                content: [{ type: "text", text: JSON.stringify({ ok: true, route: "byok-media", ...modelResult }) }],
              },
              textSummary: summary,
              route: "byok-media",
              providerId: decision.providerId,
              artifact,
            };
          } catch (error) {
            const msg = truncateRedacted(error instanceof Error ? error.message : "BYOK media generation failed", 1200);
            if (turn && this.onEvent) {
              this.onEvent({
                type: "tool.completed",
                sessionId: turn.sessionId,
                turnId: turn.turnId,
                messageId: turn.messageId,
                callId,
                ok: false,
                name: toolName,
                category: "tool",
                summary: msg,
                route: "byok-media",
                providerId: decision.providerId,
                finishedAtMs: Date.now(),
              });
            }
            return {
              error: { code: -32010, message: msg },
              textSummary: msg,
              route: "byok-media",
              providerId: decision.providerId,
            };
          }
        }
      }

      if (toolName === BYOK_MEDIA_TOOL_NAME) {
        const msg = `No BYOK ${modality} provider configured; configure a multimodal key in BYOK Settings or connect Cloud MCP.`;
        return { error: { code: -32011, message: msg }, textSummary: msg, route: "byok-media" };
      }
    }

    if (skipCloudMcp) {
      const msg = "OpenDesign Cloud MCP is disabled for this local-only session.";
      return {
        error: { code: -32002, message: msg },
        textSummary: msg,
        route: "cloud-mcp",
      };
    }

    // Forward to Cloud MCP
    if (turn && this.onEvent) {
      this.onEvent({
        type: "tool.started",
        sessionId: turn.sessionId,
        turnId: turn.turnId,
        messageId: turn.messageId,
        callId,
        name: toolName,
        category: "mcp",
        argsSummary: summarizeArgs(toolArgs),
        route: "cloud-mcp",
        startedAtMs: Date.now(),
      });
    }

    try {
      const forwarded = await this.forwardJsonRpcToCloud(
        {
          jsonrpc: "2.0",
          id: randomUUID(),
          method: "tools/call",
          params: { name: toolName, arguments: toolArgs },
        },
        signal,
      );
      if (isRecord(forwarded.error)) {
        const errMsg = truncateRedacted(
          typeof forwarded.error.message === "string" ? forwarded.error.message : "Cloud MCP tool error",
          1200,
        );
        if (turn && this.onEvent) {
          this.onEvent({
            type: "tool.completed",
            sessionId: turn.sessionId,
            turnId: turn.turnId,
            messageId: turn.messageId,
            callId,
            ok: false,
            name: toolName,
            category: "mcp",
            summary: errMsg,
            route: "cloud-mcp",
            finishedAtMs: Date.now(),
          });
        }
        return {
          error: {
            code: typeof forwarded.error.code === "number" ? forwarded.error.code : -32000,
            message: errMsg,
          },
          textSummary: errMsg,
          route: "cloud-mcp",
        };
      }

      const resultObj = isRecord(forwarded.result) ? forwarded.result : { content: [{ type: "text", text: JSON.stringify(forwarded.result ?? {}) }] };
      const rawText = extractTextFromMcpResult(resultObj);
      const extracted = extractStudioUrlAndProject(rawText);

      const artifact: LocalAgentArtifact | undefined = extracted.studioUrl
        ? {
            id: `studio:${extracted.studio ?? "design"}:${extracted.projectId ?? callId}`,
            kind: "studio",
            title: `${(extracted.studio ?? "design").toUpperCase()} Studio`,
            studio: extracted.studio,
            projectId: extracted.projectId,
            studioUrl: extracted.studioUrl,
            route: "cloud-mcp",
          }
        : undefined;

      if (turn && this.onEvent) {
        this.onEvent({
          type: "tool.completed",
          sessionId: turn.sessionId,
          turnId: turn.turnId,
          messageId: turn.messageId,
          callId,
          ok: true,
          name: toolName,
          category: "mcp",
          summary: truncateRedacted(rawText, 600),
          route: "cloud-mcp",
          ...(extracted.studioUrl ? { studioUrl: extracted.studioUrl } : {}),
          ...(artifact ? { artifact } : {}),
          finishedAtMs: Date.now(),
        });
        if (extracted.studioUrl) {
          this.onEvent({
            type: "preview.ready",
            sessionId: turn.sessionId,
            turnId: turn.turnId,
            studio: extracted.studio ?? "design",
            projectId: extracted.projectId ?? "project",
            studioUrl: extracted.studioUrl,
          });
        }
      }

      return {
        mcpResult: resultObj,
        textSummary: rawText,
        route: "cloud-mcp",
        studioUrl: extracted.studioUrl,
        artifact,
      };
    } catch (error) {
      const errMsg = truncateRedacted(error instanceof Error ? error.message : "Cloud MCP call failed", 1200);
      if (turn && this.onEvent) {
        this.onEvent({
          type: "tool.completed",
          sessionId: turn.sessionId,
          turnId: turn.turnId,
          messageId: turn.messageId,
          callId,
          ok: false,
          name: toolName,
          category: "mcp",
          summary: errMsg,
          route: "cloud-mcp",
          finishedAtMs: Date.now(),
        });
      }
      return {
        error: { code: -32002, message: errMsg },
        textSummary: errMsg,
        route: "cloud-mcp",
      };
    }
  }

  private async ensureCloudInitialized(signal?: AbortSignal): Promise<void> {
    if (this.cloudInitialized) return;
    if (this.cloudInitInflight) {
      await this.cloudInitInflight;
      return;
    }

    const initTask = (async () => {
      const initRes = await this.sendRawCloudJsonRpc(
        {
          jsonrpc: "2.0",
          id: randomUUID(),
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "opendesign-local-relay", version: "1.0.0" },
          },
        },
        signal,
        false,
      );
      if (initRes.statusCode >= 200 && initRes.statusCode < 300) {
        // Complete the MCP Streamable HTTP handshake with `notifications/initialized` (best-effort).
        await this.sendRawCloudJsonRpc(
          { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
          signal,
          false,
        ).catch(() => {
          // fail-open: some stateless MCP gateways do not require notifications/initialized
          return undefined;
        });
        this.cloudInitialized = true;
        return;
      }
      // Minimal stateless servers that do not implement `initialize` (400/405/501) still accept tools/* calls.
      if (initRes.statusCode === 400 || initRes.statusCode === 405 || initRes.statusCode === 501) {
        this.cloudInitialized = true;
        return;
      }
      throw new Error(
        `Cloud MCP initialize returned HTTP ${String(initRes.statusCode)}: ${redactSensitiveText(initRes.rawText.slice(0, 240))}`,
      );
    })();

    this.cloudInitInflight = initTask;
    try {
      await initTask;
    } finally {
      if (this.cloudInitInflight === initTask) {
        this.cloudInitInflight = null;
      }
    }
  }

  private async sendRawCloudJsonRpc(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
    forceRefreshToken = false,
  ): Promise<{
    readonly statusCode: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly data: Record<string, unknown> | null;
    readonly rawText: string;
  }> {
    const token = await this.oauthClient.getValidAccessToken(forceRefreshToken);
    if (!token) {
      throw new Error("Open Design Cloud MCP is not authorized. Connect Cloud MCP in Local Agent Settings.");
    }

    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    };
    if (this.mcpSessionId) {
      headers["mcp-session-id"] = this.mcpSessionId;
    }

    const res = await httpJson<Record<string, unknown>>({
      method: "POST",
      url: this.oauthClient.getEndpoint(),
      headers,
      body: JSON.stringify(payload),
      timeoutMs: 90_000,
      signal,
    });

    if (res.headers["mcp-session-id"]) {
      this.mcpSessionId = res.headers["mcp-session-id"];
    }

    if (res.statusCode === 401 && !forceRefreshToken) {
      return this.sendRawCloudJsonRpc(payload, signal, true);
    }

    return res;
  }

  private async forwardJsonRpcToCloud(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
    reinitRetried = false,
  ): Promise<Record<string, unknown>> {
    const method = typeof payload.method === "string" ? payload.method : "";
    if (method !== "initialize" && method !== "notifications/initialized") {
      await this.ensureCloudInitialized(signal);
    }

    const res = await this.sendRawCloudJsonRpc(payload, signal, false);

    // Streamable HTTP MCP servers return HTTP 404 when an `mcp-session-id` expires; re-initialize once.
    if (res.statusCode === 404 && this.mcpSessionId && !reinitRetried) {
      this.mcpSessionId = null;
      this.cloudInitialized = false;
      this.cloudInitInflight = null;
      return this.forwardJsonRpcToCloud(payload, signal, true);
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`Cloud MCP returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.rawText.slice(0, 240))}`);
    }

    if (isRecord(res.data)) {
      this.oauthClient.setLastError(null);
      return res.data;
    }

    // Streamable HTTP servers may reply with `data: { ... }` SSE lines even for a single JSON-RPC call.
    const parsedFromSse = parseSingleSseJsonRpc(res.rawText);
    if (parsedFromSse) {
      this.oauthClient.setLastError(null);
      return parsedFromSse;
    }
    throw new Error("Cloud MCP returned an unrecognized response payload");
  }
}

function extractTextFromMcpResult(result: Record<string, unknown>): string {
  if (Array.isArray(result.content)) {
    const parts: string[] = [];
    for (const block of result.content) {
      if (isRecord(block) && typeof block.text === "string") {
        parts.push(block.text);
      }
    }
    if (parts.length > 0) return parts.join("\n");
  }
  return JSON.stringify(result);
}

function parseSingleSseJsonRpc(raw: string): Record<string, unknown> | null {
  let last: Record<string, unknown> | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed: unknown = JSON.parse(payload);
      if (isRecord(parsed)) last = parsed;
    } catch {
      // fail-open: skip partial or non-JSON SSE control frames
    }
  }
  return last;
}
