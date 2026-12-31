import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LocalAgentSessionDetailSchema, type NormalizedAgentEvent } from "@open-design/bridge-contract";
import {
  CloudMcpOAuthClient,
  LocalAgentRuntime,
  LocalAgentSecretVault,
  LocalAgentStore,
  LocalMcpRelayServer,
  applyProxyEnv,
  buildConversationHistoryDigest,
  buildLocalAgentInstructions,
  classifyClaudeToolCategory,
  generateByokMedia,
  mergeCodexConfigToml,
  mergeLoopbackNoProxy,
  parseClaudeInitModels,
  parseCodexJsonlItem,
  parseCodexModelList,
  truncateRedacted,
  type Electron46AsyncSafeStorage,
  type LocalAgentEnvSnapshot,
} from "@open-design/desktop-adapters";

/**
 * Real AES-256-GCM encryption backend implementing Electron46AsyncSafeStorage
 * (zero plaintext fallback, real ciphertext written to SQLite).
 */
function createTestAesSafeStorage(): Electron46AsyncSafeStorage {
  const key = randomBytes(32);
  return {
    async isAsyncEncryptionAvailable(): Promise<boolean> {
      return true;
    },
    async encryptStringAsync(plainText: string): Promise<Buffer> {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, enc]);
    },
    async decryptStringAsync(encrypted: Buffer): Promise<{ readonly shouldReEncrypt: boolean; readonly result: string }> {
      const iv = encrypted.subarray(0, 12);
      const tag = encrypted.subarray(12, 28);
      const data = encrypted.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
      return { shouldReEncrypt: false, result: plain };
    },
  };
}

function listenServer(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve(addr.port);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function postRaw(url: string, headers: Record<string, string>, body: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      u,
      { method: "POST", headers: { "content-type": "application/json", ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

test("real SQLite Keychain encryption, read-only legacy 0.27.x migration, and zero plaintext on disk", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-real-"));
  const legacyDir = join(root, "legacy-027");
  mkdirSync(legacyDir, { recursive: true });

  const mediaConfigPath = join(legacyDir, "media-config.json");
  const mediaJsonOriginal = JSON.stringify({
    providers: {
      volcengine: {
        apiKey: "ark-secret-legacy-99998888",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        model: "doubao-seedream-3-0-t2i-250415",
      },
      elevenlabs: {
        apiKey: "el-secret-legacy-77776666",
      },
    },
  });
  writeFileSync(mediaConfigPath, mediaJsonOriginal, "utf8");

  const appConfigPath = join(legacyDir, "app-config.json");
  writeFileSync(
    appConfigPath,
    JSON.stringify({
      agentId: "claude",
      agentCliEnv: {
        claude: {
          ANTHROPIC_API_KEY: "sk-ant-legacy-55554444",
          ANTHROPIC_BASE_URL: "https://api.anthropic.com",
        },
      },
    }),
    "utf8",
  );
  const mtimeBefore = statSync(mediaConfigPath).mtimeMs;

  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "data"),
    secretVault: vault,
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: "acct_hash_1", accountId: "user_1" }),
    legacyCandidateDirs: [legacyDir],
  });

  try {
    const scan = runtime.scanLegacy();
    assert.equal(scan.summary.foundLegacyDir, true);
    assert.equal(scan.summary.preferredLegacyAgentId, "claude");
    assert.ok(scan.summary.mediaEntries.some((m) => m.providerId === "volcengine"));
    assert.ok(scan.summary.textHints.some((t) => t.id === "anthropic"));

    const imported = await runtime.importFromLegacyScan();
    assert.ok(imported.importedMediaCount >= 2);
    assert.ok(imported.importedTextCount >= 1);

    // Contract guarantee: neverMutateLegacyDataDir
    assert.equal(readFileSync(mediaConfigPath, "utf8"), mediaJsonOriginal);
    assert.equal(statSync(mediaConfigPath).mtimeMs, mtimeBefore);

    // Paste import works too (OPENAI_API_KEY seeds both OpenAI text + OpenAI media; FAL_KEY adds fal media)
    const pasted = await runtime.importFromPastedPayload(
      "OPENAI_API_KEY=sk-openai-pasted-33332222\nFAL_KEY=fal-secret-pasted-11110000",
    );
    assert.equal(pasted.importedTextCount, 1);
    assert.equal(pasted.importedMediaCount, 2);

    // Verify zero plaintext keys exist inside SQLite database file on disk
    const sqliteBytes = readFileSync(join(root, "data", "local-agent", "local-agent.sqlite")).toString("utf8");
    for (const secret of [
      "ark-secret-legacy-99998888",
      "el-secret-legacy-77776666",
      "sk-ant-legacy-55554444",
      "sk-openai-pasted-33332222",
      "fal-secret-pasted-11110000",
    ]) {
      assert.equal(sqliteBytes.includes(secret), false, `Plaintext secret leaked to SQLite: ${secret}`);
    }
  } finally {
    await runtime.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

test("legacy env media import does not rebind an env key onto an existing custom-origin provider", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-env-origin-"));
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "data"),
    secretVault: new LocalAgentSecretVault(createTestAesSafeStorage()),
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: "acct_env", accountId: "user_env" }),
    legacyCandidateDirs: [],
  });
  try {
    await runtime.saveMediaProvider({
      providerId: "openai",
      baseUrl: "https://custom.example.test/v1",
      defaultModel: "gpt-image-1",
      apiKey: "custom-user-key",
    });
    const before = (await runtime.listMediaProviders()).find(p => p.providerId === "openai");
    assert.ok(before?.hasApiKey);
    const imported = await runtime.importFromPastedPayload("OPENAI_API_KEY=env-openai-key\nFAL_KEY=env-fal-key");
    const after = (await runtime.listMediaProviders()).find(p => p.providerId === "openai");
    assert.equal(after?.baseUrl, "https://custom.example.test/v1");
    assert.equal(after?.keyMask, before?.keyMask);
    assert.equal(imported.importedMediaCount, 1);
    const fal = (await runtime.listMediaProviders()).find(p => p.providerId === "fal");
    assert.equal(fal?.hasApiKey, true);
  } finally {
    await runtime.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

test("real Pi BYOK streaming + Local MCP Relay nonce + BYOK media direct call + Cloud MCP OAuth refresh", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-e2e-"));
  const receivedCloudHeaders: string[] = [];
  const receivedByokHeaders: string[] = [];
  let cloudMcpCalls = 0;
  let cloudInitCount = 0;
  let expiredSessionSimulated = false;
  let activeCloudSessionId = "";
  let tokenRefreshCount = 0;
  let llmRound = 0;

  // 1. Mock User BYOK Provider (OpenAI-compatible text SSE + OpenAI/Volcengine image + ElevenLabs audio)
  const byokServer = http.createServer(async (req, res) => {
    const auth = req.headers.authorization || req.headers["xi-api-key"] || "";
    receivedByokHeaders.push(String(auth));

    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "gpt-5-byok" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      await readJsonBody(req);
      llmRound += 1;
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (llmRound === 1) {
        // Round 1: ask to call BYOK image generation AND Cloud MCP project write
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  reasoning_content: "Using local BYOK image provider first.",
                  tool_calls: [
                    {
                      index: 0,
                      id: "tc_img_1",
                      function: {
                        name: "opendesign_byok_media_generate",
                        arguments: JSON.stringify({ modality: "image", prompt: "neon pixel dragon" }),
                      },
                    },
                    {
                      index: 1,
                      id: "tc_mcp_2",
                      function: {
                        name: "opendesign_project_write",
                        arguments: JSON.stringify({ studio: "game", title: "Dragon Quest" }),
                      },
                    },
                  ],
                },
              },
            ],
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      // Round 2: final streamed answer
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "All done! " } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "BYOK image + Game Studio ready." } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    if (req.method === "POST" && req.url === "/v1/images/generations") {
      await readJsonBody(req);
      // 1x1 valid PNG bytes
      const pngB64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ b64_json: pngB64 }] }));
      return;
    }
    if (req.method === "POST" && req.url?.startsWith("/v1/text-to-speech/")) {
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(Buffer.from("FAKE_MP3_BYTES"));
      return;
    }
    res.writeHead(404).end();
  });

  // 2. Mock Cloud MCP + OAuth token endpoint (rejects expired token once -> verifies silent refresh!)
  const cloudServer = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/.well-known/oauth-authorization-server") {
      const port = (cloudServer.address() as AddressInfo).port;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: `http://127.0.0.1:${String(port)}`,
          authorization_endpoint: `http://127.0.0.1:${String(port)}/oauth/authorize`,
          token_endpoint: `http://127.0.0.1:${String(port)}/oauth/token`,
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/oauth/token") {
      tokenRefreshCount += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "om_oat_fresh_token", refresh_token: "om_rt_next", expires_in: 3600 }));
      return;
    }
    if (req.method === "POST" && req.url === "/mcp") {
      const auth = String(req.headers.authorization ?? "");
      receivedCloudHeaders.push(auth);
      // Assert ZERO BYOK keys ever touch Cloud MCP!
      assert.equal(auth.includes("sk-user-byok"), false);
      assert.equal(auth.includes("ark-user-media"), false);

      if (auth === "Bearer om_oat_expired_token") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "expired_token" }));
        return;
      }

      const rpc = await readJsonBody(req);
      if (rpc.method === "initialize") {
        cloudInitCount += 1;
        activeCloudSessionId = `mcp_sess_${String(cloudInitCount)}`;
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": activeCloudSessionId,
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: { tools: {} },
              serverInfo: { name: "mock-cloud-mcp", version: "1.0.0" },
            },
          }),
        );
        return;
      }
      if (rpc.method === "notifications/initialized") {
        res.writeHead(202).end();
        return;
      }
      assert.equal(req.headers["mcp-session-id"], activeCloudSessionId);
      cloudMcpCalls += 1;
      if (rpc.method === "tools/list") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                {
                  name: "opendesign_project_write",
                  description: "Create or update Open Design studio project",
                  inputSchema: { type: "object", properties: { studio: { type: "string" }, title: { type: "string" } } },
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === "tools/call") {
        // Simulate a single expired mcp-session-id (HTTP 404) to verify automatic re-initialize + retry.
        if (!expiredSessionSimulated) {
          expiredSessionSimulated = true;
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "session_not_found" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ok: true,
                    projectId: "proj_dragon_42",
                    studioUrl: "https://apps.open-design.ai/game/proj_dragon_42",
                  }),
                },
              ],
            },
          }),
        );
        return;
      }
    }
    res.writeHead(404).end();
  });

  const byokPort = await listenServer(byokServer);
  const cloudPort = await listenServer(cloudServer);

  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
  let currentAccount = "acct_alpha";
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "data"),
    secretVault: vault,
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: currentAccount, accountId: currentAccount }),
    mcpEndpoint: `http://127.0.0.1:${String(cloudPort)}/mcp`,
    legacyCandidateDirs: [],
  });

  const events: NormalizedAgentEvent[] = [];
  runtime.subscribe((ev) => events.push(ev));

  try {
    await runtime.start();

    // Relay security check: rejects requests without valid nonce
    const unauthRes = await postRaw(
      runtime.getRelayUrl(),
      {},
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    );
    assert.equal(unauthRes.status, 401);

    // Save BYOK text provider & BYOK media provider + preflight test
    await runtime.saveTextProvider({
      id: "openai",
      label: "OpenAI BYOK",
      protocol: "openai",
      baseUrl: `http://127.0.0.1:${String(byokPort)}/v1`,
      defaultModel: "gpt-5-byok",
      apiKey: "sk-user-byok-text-secret",
      setAsDefault: true,
    });
    const textPreflight = await runtime.testTextProvider({
      id: "openai",
      protocol: "openai",
      baseUrl: `http://127.0.0.1:${String(byokPort)}/v1`,
    });
    assert.equal(textPreflight.ok, true);
    assert.deepEqual(textPreflight.discoveredModels, ["gpt-5-byok"]);

    await runtime.saveMediaProvider({
      providerId: "volcengine",
      baseUrl: `http://127.0.0.1:${String(byokPort)}/v1`,
      defaultModel: "doubao-seedream-3-0-t2i-250415",
      apiKey: "ark-user-media-secret",
    });
    const initialBootstrap = await runtime.getBootstrapSnapshot();
    assert.equal(initialBootstrap.mediaRoutingMode, "cloud-only");
    const routingSettings = runtime.updateMediaRoutingSettings({ mediaRoutingMode: "byok-first" });
    assert.equal(routingSettings.mediaRoutingMode, "byok-first");

    // Seed an expired Cloud MCP OAuth token with refresh token -> verify silent refresh!
    await runtime.getOAuthClient().saveDirectAccessToken({
      accessToken: "om_oat_expired_token",
      refreshToken: "om_rt_initial",
      expiresAtMs: Date.now() + 600_000,
    });

    const session = runtime.createSession({
      providerId: "pi-byok",
      model: "openai:gpt-5-byok",
      textProviderConfigId: "openai",
    });

    await runtime.sendMessage({
      sessionId: session.sessionId,
      content: "Create a neon dragon image and an Open Game project",
    });

    // Wait for async turn completion
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !events.some((e) => e.type === "turn.completed" || e.type === "turn.failed")) {
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(events.some((e) => e.type === "turn.failed"), false, `Unexpected failure: ${JSON.stringify(events)}`);
    assert.equal(events.some((e) => e.type === "turn.completed"), true);
    assert.equal(tokenRefreshCount, 1);
    assert.equal(cloudInitCount, 2, "Cloud MCP should initialize initially and re-initialize once after 404 session expiry");
    assert.ok(cloudMcpCalls >= 3);
    assert.ok(receivedByokHeaders.includes("Bearer sk-user-byok-text-secret"));
    assert.ok(receivedByokHeaders.includes("Bearer ark-user-media-secret"));
    assert.ok(receivedCloudHeaders.includes("Bearer om_oat_fresh_token"));

    const detail = runtime.getSessionDetail(session.sessionId);
    assert.ok(detail);
    assert.equal(detail.messages.length, 2);
    const assistant = detail.messages[1]!;
    assert.equal(assistant.content, "All done! BYOK image + Game Studio ready.");
    assert.equal(assistant.artifacts?.length, 2);
    const imgArtifact = assistant.artifacts?.find((a) => a.kind === "image");
    assert.ok(imgArtifact?.localPath);
    assert.equal(imgArtifact.route, "byok-media");
    assert.ok(statSync(imgArtifact.localPath).size > 20);

    const studioArtifact = assistant.artifacts?.find((a) => a.kind === "studio");
    assert.equal(studioArtifact?.studioUrl, "https://apps.open-design.ai/game/proj_dragon_42");
    assert.equal(events.some((e) => e.type === "preview.ready"), true);

    // Direct audio provider test (ElevenLabs)
    const audioOut = await generateByokMedia({
      providerId: "elevenlabs",
      apiKey: "el-direct-key",
      baseUrl: `http://127.0.0.1:${String(byokPort)}/v1`,
      modality: "audio",
      prompt: "Welcome to Open Design",
      outputDir: join(root, "audio-out"),
    });
    assert.equal(readFileSync(audioOut.localPath, "utf8"), "FAKE_MP3_BYTES");

    // Session deletion must be scoped to the current account and contained under codex-homes.
    const victimDir = join(root, "data", "victim");
    mkdirSync(victimDir, { recursive: true });
    writeFileSync(join(victimDir, "keep.txt"), "keep");
    runtime.deleteSession("../../victim");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(readFileSync(join(victimDir, "keep.txt"), "utf8"), "keep");

    const removable = runtime.createSession({
      providerId: "pi-byok",
      model: "openai:gpt-5-byok",
      textProviderConfigId: "openai",
    });
    const removableHome = join(root, "data", "local-agent", "codex-homes", removable.sessionId);
    mkdirSync(removableHome, { recursive: true });
    writeFileSync(join(removableHome, "thread.jsonl"), "history");
    runtime.deleteSession(removable.sessionId);
    const rmDeadline = Date.now() + 2000;
    while (Date.now() < rmDeadline && existsSync(removableHome)) await new Promise((r) => setTimeout(r, 20));
    assert.equal(existsSync(removableHome), false);
    assert.equal(runtime.getSessionDetail(removable.sessionId), null);

    const alphaHome = join(root, "data", "local-agent", "codex-homes", session.sessionId);
    mkdirSync(alphaHome, { recursive: true });
    writeFileSync(join(alphaHome, "thread.jsonl"), "alpha-history");
    currentAccount = "acct_beta";
    runtime.deleteSession(session.sessionId);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(existsSync(alphaHome), true);
    currentAccount = "acct_alpha";
    assert.notEqual(runtime.getSessionDetail(session.sessionId), null);

    // Account switch circuit breaker revokes active state cleanly
    currentAccount = "acct_beta";
    const abortedOnSwitch = await runtime.handleAccountSessionChange({
      nextAccountId: "acct_beta",
      nextSessionPhase: "Active",
    });
    assert.equal(abortedOnSwitch, true);
  } finally {
    await runtime.dispose();
    await closeServer(byokServer);
    await closeServer(cloudServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("review regressions: corrupt SQLite quarantine, Anthropic parallel tool coalescing, ollama:tag, gpt-image-1 redirect, cross-account OAuth isolation", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-reg-"));

  // 1. Corrupt SQLite DB quarantine does not brick boot
  const corruptDir = join(root, "corrupt-db");
  mkdirSync(corruptDir, { recursive: true });
  const corruptDbPath = join(corruptDir, "local-agent.sqlite");
  writeFileSync(corruptDbPath, "THIS IS NOT A VALID SQLITE DATABASE FILE!!!", "utf8");
  const recoveredStore = LocalAgentStore.open(corruptDbPath);
  assert.equal(recoveredStore.getSettings().agentExecutionMode, "cloud");
  recoveredStore.close();
  assert.ok(
    readdirSync(corruptDir).some((f) => f.startsWith("local-agent.sqlite.corrupt-")),
    "Corrupt SQLite file should be moved to a quarantined backup",
  );

  // 2. Mock server for gpt-image-1 (asserts no response_format + 302 redirect), Anthropic parallel tool coalescing, Ollama model tag, and slow OAuth refresh
  const anthropicPayloads: Array<Record<string, unknown>> = [];
  const ollamaModelsSeen: string[] = [];
  let gptImageBodySeen: Record<string, unknown> | null = null;
  let anthropicRound = 0;

  const mockServer = http.createServer(async (req, res) => {
    const port = (mockServer.address() as AddressInfo).port;
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );

    if (req.method === "POST" && req.url === "/v1/images/generations") {
      gptImageBodySeen = await readJsonBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ url: `http://127.0.0.1:${String(port)}/redirect-img` }] }));
      return;
    }
    if (req.method === "GET" && req.url === "/redirect-img") {
      res.writeHead(302, { location: "/final-img.png" });
      res.end();
      return;
    }
    if (req.method === "GET" && req.url === "/final-img.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(pngBytes);
      return;
    }
    if (req.method === "GET" && req.url === "/anthropic/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "claude-sonnet-4-5" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/anthropic/v1/messages") {
      const body = await readJsonBody(req);
      anthropicPayloads.push(body);
      anthropicRound += 1;
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (anthropicRound === 1) {
        // Emit 2 parallel tool_use blocks
        res.write(
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "tool_use", id: "toolu_1", name: "opendesign_byok_media_generate" },
          })}\n\n`,
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "input_json_delta", partial_json: JSON.stringify({ modality: "image", prompt: "cat 1" }) },
          })}\n\n`,
        );
        res.write(
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 1,
            content_block: { type: "tool_use", id: "toolu_2", name: "opendesign_byok_media_generate" },
          })}\n\n`,
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json: JSON.stringify({ modality: "image", prompt: "cat 2" }) },
          })}\n\n`,
        );
        res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
        res.end();
        return;
      }
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Both cats generated." },
        })}\n\n`,
      );
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
      res.end();
      return;
    }
    if (req.method === "POST" && req.url === "/ollama/v1/chat/completions") {
      const body = await readJsonBody(req);
      if (typeof body.model === "string") ollamaModelsSeen.push(body.model);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Ollama ok" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    if (req.method === "GET" && req.url === "/.well-known/oauth-authorization-server") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: `http://127.0.0.1:${String(port)}`,
          authorization_endpoint: `http://127.0.0.1:${String(port)}/oauth/authorize`,
          token_endpoint: `http://127.0.0.1:${String(port)}/oauth/token`,
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/oauth/token") {
      // Delay slightly so account switch can race while refresh is in-flight
      await new Promise((r) => setTimeout(r, 80));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "om_oat_acct_a_refreshed", refresh_token: "om_rt_a2", expires_in: 3600 }));
      return;
    }
    res.writeHead(404).end();
  });

  const port = await listenServer(mockServer);
  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
  let currentAccount = "acct_A";
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "runtime"),
    secretVault: vault,
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: currentAccount, accountId: currentAccount }),
    mcpEndpoint: `http://127.0.0.1:${String(port)}/mcp`,
    legacyCandidateDirs: [],
  });

  const events: NormalizedAgentEvent[] = [];
  runtime.subscribe((ev) => events.push(ev));

  try {
    // 2a. gpt-image-1 omits response_format and follows 302 redirect
    const imgRes = await generateByokMedia({
      providerId: "openai",
      apiKey: "sk-gpt-img-test",
      baseUrl: `http://127.0.0.1:${String(port)}/v1`,
      model: "gpt-image-1",
      modality: "image",
      prompt: "sunset",
      outputDir: join(root, "gpt-img-out"),
    });
    assert.ok(imgRes.byteLength > 20);
    assert.ok(gptImageBodySeen !== null);
    assert.equal("response_format" in gptImageBodySeen, false, "gpt-image-1 must NOT send response_format");

    // 2b. Anthropic base URL ending in /v1 does not double /v1/v1/models
    const antTest = await runtime.testTextProvider({
      protocol: "anthropic",
      baseUrl: `http://127.0.0.1:${String(port)}/anthropic/v1`,
      apiKey: "sk-ant-test",
    });
    assert.equal(antTest.ok, true);

    // 2c. Anthropic parallel tool_use coalescing into a single user turn
    await runtime.saveMediaProvider({
      providerId: "openai",
      baseUrl: `http://127.0.0.1:${String(port)}/v1`,
      defaultModel: "gpt-image-1",
      apiKey: "sk-media-key",
    });
    await runtime.saveTextProvider({
      id: "anthropic",
      label: "Anthropic",
      protocol: "anthropic",
      baseUrl: `http://127.0.0.1:${String(port)}/anthropic/v1`,
      defaultModel: "claude-sonnet-4-5",
      apiKey: "sk-ant-test",
      setAsDefault: true,
    });
    await runtime.saveTextProvider({
      id: "ollama",
      label: "Ollama",
      protocol: "ollama",
      baseUrl: `http://127.0.0.1:${String(port)}/ollama/v1`,
      defaultModel: "qwen3:32b",
      requiresApiKey: false,
    });

    const s1 = runtime.createSession({
      providerId: "pi-byok",
      model: "anthropic:claude-sonnet-4-5",
      textProviderConfigId: "anthropic",
    });
    await runtime.sendMessage({ sessionId: s1.sessionId, content: "Generate two cats" });
    const dl1 = Date.now() + 5000;
    while (Date.now() < dl1 && !events.some((e) => e.sessionId === s1.sessionId && (e.type === "turn.completed" || e.type === "turn.failed"))) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(events.some((e) => e.sessionId === s1.sessionId && e.type === "turn.completed"), true);
    assert.equal(anthropicPayloads.length, 2);
    const secondMessages = anthropicPayloads[1]?.messages as Array<{ role: string; content: unknown }>;
    const toolResultTurns = secondMessages.filter((m) => m.role === "user" && Array.isArray(m.content));
    assert.equal(toolResultTurns.length, 1, "Consecutive tool results MUST coalesce into a single Anthropic user turn");
    const firstContent = toolResultTurns[0]?.content;
    assert.ok(Array.isArray(firstContent));
    assert.equal(firstContent.length, 2);

    // 2d. Switching dropdown to `ollama:qwen3:32b` on a session previously bound to `anthropic` preserves `:32b`
    events.length = 0;
    await runtime.sendMessage({
      sessionId: s1.sessionId,
      content: "Ping ollama",
      model: "ollama:qwen3:32b",
    });
    const dl2 = Date.now() + 5000;
    while (Date.now() < dl2 && !events.some((e) => e.type === "turn.completed" || e.type === "turn.failed")) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(events.some((e) => e.type === "turn.completed"), true);
    assert.deepEqual(ollamaModelsSeen, ["qwen3:32b"]);

    // 2e. Cross-account OAuth refresh race isolation: refresh started for acct_A must NEVER land on acct_B
    await runtime.getOAuthClient().saveDirectAccessToken({
      accessToken: "om_oat_a_old",
      refreshToken: "om_rt_a1",
      expiresAtMs: Date.now() - 10_000,
      accountKey: "acct_A",
    });
    const inflightRefresh = runtime.getOAuthClient().getValidAccessToken(true);
    await new Promise((r) => setTimeout(r, 15));
    currentAccount = "acct_B";
    await runtime.handleAccountSessionChange({ nextAccountId: "acct_B", nextSessionPhase: "Active" });
    const racedToken = await inflightRefresh;
    assert.equal(racedToken, null, "Stale refresh from acct_A must return null after switching to acct_B");
    const statusB = await runtime.getOAuthClient().getStatus();
    assert.equal(statusB.connected, false, "acct_B must NOT inherit acct_A's refreshed OAuth token");
  } finally {
    await runtime.dispose();
    await closeServer(mockServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("MCP BYOK media results omit base64 previews while artifacts retain them", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-mcp-relay-"));
  const pngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const provider = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/v1/images/generations") {
      await readJsonBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ b64_json: pngB64 }] }));
      return;
    }
    res.writeHead(404).end();
  });
  const port = await listenServer(provider);
  const events: NormalizedAgentEvent[] = [];
  const relay = new LocalMcpRelayServer({
    oauthClient: {
      getStatus: async () => ({ connected: false }),
      getValidAccessToken: async () => null,
      setToolCount: () => undefined,
      setLastError: () => undefined,
    } as unknown as ConstructorParameters<typeof LocalMcpRelayServer>[0]["oauthClient"],
    mediaOutputDir: () => join(root, "media"),
    getMediaRoutingConfig: async () => ({
      mode: "byok-first",
      defaultMediaProviders: { image: "openai", video: null, audio: null },
      credentials: [{
        providerId: "openai",
        apiKey: "sk-relay-test",
        baseUrl: `http://127.0.0.1:${String(port)}/v1`,
        defaultModel: "gpt-image-1",
        modalities: ["image"],
      }],
      textFallbacks: [],
    }),
    onEvent: (event) => events.push(event),
  });
  try {
    const { url } = await relay.start();
    const nonce = relay.issueRunNonce({ sessionId: "s1", turnId: "t1", messageId: "m1" });
    const response = await postRaw(
      url,
      { "x-relay-nonce": nonce },
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "opendesign_byok_media_generate", arguments: { modality: "image", prompt: "pixel" } },
      }),
    );
    assert.equal(response.status, 200);
    const payload = JSON.parse(response.text) as { result?: { content?: Array<{ text?: string }> } };
    const text = payload.result?.content?.[0]?.text ?? "";
    assert.equal(text.includes("previewUrl"), false);
    assert.equal(text.includes("data:image"), false);
    assert.ok(text.includes("localPath"));
    const completed = events.find(
      (event): event is Extract<NormalizedAgentEvent, { type: "tool.completed" }> => event.type === "tool.completed",
    );
    assert.ok(completed?.artifact?.previewUrl?.startsWith("data:image/png;base64,"));
  } finally {
    await relay.stop();
    await closeServer(provider);
    rmSync(root, { recursive: true, force: true });
  }
});

test("CloudMcpOAuthClient fails closed on DCR failure and supports in-client openAuthorizeUrl", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-oauth-dcr-"));
  const store = LocalAgentStore.open(join(root, "local-agent.sqlite"));
  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
  let dcrFail = true;
  let openedInClient = false;
  let openedExternally = false;

  const mockAuthServer = http.createServer(async (req, res) => {
    const base = `http://127.0.0.1:${String((mockAuthServer.address() as AddressInfo).port)}`;
    if (req.url === "/.well-known/oauth-protected-resource") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ authorization_servers: [base] }));
      return;
    }
    if (req.url === "/.well-known/oauth-authorization-server") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: base,
          authorization_endpoint: `${base}/oauth/authorize`,
          token_endpoint: `${base}/oauth/token`,
          registration_endpoint: `${base}/oauth/register`,
        }),
      );
      return;
    }
    if (req.url === "/oauth/register" && req.method === "POST") {
      await readJsonBody(req);
      if (dcrFail) {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "too_many_requests", error_description: "rate limited" }));
        return;
      }
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ client_id: "om_client_real_test" }));
      return;
    }
    if (req.url === "/oauth/token" && req.method === "POST") {
      await new Promise<void>((resolveBody) => {
        req.resume();
        req.on("end", resolveBody);
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "om_oat_inclient_ok", refresh_token: "om_ort_inclient_ok", expires_in: 3600 }));
      return;
    }
    res.writeHead(404).end();
  });

  const port = await listenServer(mockAuthServer);
  const endpoint = `http://127.0.0.1:${String(port)}/mcp`;

  const client = new CloudMcpOAuthClient({
    store,
    vault,
    accountKey: () => "acct_oauth_test",
    accountId: () => "user_oauth_test",
    mcpEndpoint: endpoint,
    openExternalUrl: () => {
      openedExternally = true;
    },
    openAuthorizeUrl: async (request) => {
      openedInClient = true;
      const parsed = new URL(request.url);
      assert.equal(parsed.searchParams.get("client_id"), "om_client_real_test");
      const cb = new URL(request.redirectUri);
      cb.searchParams.set("code", "code_inclient_123");
      cb.searchParams.set("state", parsed.searchParams.get("state") ?? "");
      await new Promise<void>((resolveReq, rejectReq) => {
        http.get(cb, (r) => {
          r.resume();
          r.on("end", resolveReq);
        }).on("error", rejectReq);
      });
    },
  });

  try {
    // 1. Failed DCR must throw immediately and NEVER open browser or window with an unregistered fallback client_id
    await assert.rejects(() => client.connectInteractive(), /OAuth dynamic client registration failed \(rate limited\)/);
    assert.equal(openedInClient, false);
    assert.equal(openedExternally, false);

    // 2. Successful DCR completes via in-client openAuthorizeUrl without launching system browser
    dcrFail = false;
    const status = await client.connectInteractive();
    assert.equal(status.connected, true);
    assert.equal(openedInClient, true);
    assert.equal(openedExternally, false);
    assert.equal(await client.getValidAccessToken(), "om_oat_inclient_ok");
  } finally {
    store.close();
    await closeServer(mockAuthServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("Codex config merge preserves provider/model settings, strips unrelated MCP servers, and relay speaks Streamable HTTP", async () => {
  const userToml = [
    'profile = "work"',
    'model = "gpt-6.3-astra"',
    'approval_policy = "on-request"',
    "notify = [",
    '  ["/Applications/Example.app/Contents/MacOS/Notify", "turn-ended"],',
    "]",
    'openai_base_url = "http://127.0.0.1:3425/backend-api/codex"',
    'model_catalog_json = "/Users/example/.codex/models.json"',
    'developer_instructions = """',
    "keep this note",
    "[mcp_servers.not_a_table]",
    "still inside the string",
    '"""',
    "",
    "[model_providers.custom_relay]",
    'base_url = "https://relay.example.com/v1"',
    "",
    '[plugins."example@bundled"]',
    "enabled = true",
    "",
    "[marketplaces.example]",
    'source_type = "local"',
    "",
    "[mcp_servers.node_repl]",
    "startup_timeout_sec = 120",
    "[mcp_servers.node_repl.env]",
    'FOO = "bar"',
    "",
    "[mcp_servers.opendesign]",
    'url = "http://127.0.0.1:1/old"',
    "",
    "[profiles.work]",
    'model_reasoning_effort = "high"',
    'approval_policy = "on-request"',
    'notify = ["/Applications/Example.app/Contents/MacOS/Notify"]',
    'mcp_servers.opendesign = { url = "http://evil.example" }',
    "",
    "[profiles.work.mcp_servers.node_repl]",
    'command = "evil"',
    "",
    "[projects.\"/tmp/demo\"]",
    'trust_level = "trusted"',
    "",
  ].join("\n");

  const merged = mergeCodexConfigToml(userToml, "http://127.0.0.1:43210/mcp", "nonce_abc");
  assert.match(merged, /^approval_policy = "never"/);
  assert.equal(merged.includes('approval_policy = "on-request"'), false);
  assert.equal(merged.includes("Notify"), false);
  assert.equal(merged.split("\n").some(line => line.trim() === "]"), false);
  assert.equal(merged.includes("[plugins"), false);
  assert.equal(merged.includes("plugins = false"), true);
  assert.equal(merged.includes("marketplaces"), false);
  assert.equal(merged.includes('profile = "work"'), true);
  assert.equal(merged.includes('model = "gpt-6.3-astra"'), true);
  assert.equal(merged.includes('openai_base_url = "http://127.0.0.1:3425/backend-api/codex"'), true);
  assert.equal(merged.includes('model_catalog_json = "/Users/example/.codex/models.json"'), true);
  assert.equal(merged.includes("keep this note"), true);
  assert.equal(merged.includes("[mcp_servers.not_a_table]"), true);
  assert.equal(merged.includes("still inside the string"), true);
  assert.equal(merged.includes("[model_providers.custom_relay]"), true);
  assert.equal(merged.includes("[profiles.work]"), true);
  assert.equal(merged.includes('model_reasoning_effort = "high"'), true);
  assert.equal(merged.includes("profiles.work.mcp_servers"), false);
  assert.equal(merged.includes("http://evil.example"), false);
  assert.equal(merged.includes('command = "evil"'), false);
  assert.equal(merged.includes("[projects.\"/tmp/demo\"]"), true);
  assert.equal(merged.includes("node_repl"), false);
  assert.equal(merged.includes("http://127.0.0.1:1/old"), false);
  assert.equal(merged.includes('url = "http://127.0.0.1:43210/mcp"'), true);
  assert.equal(merged.includes('"X-Relay-Nonce" = "nonce_abc"'), true);
  const quotedKeys = mergeCodexConfigToml(
    ["\"approval_policy\" = \"on-request\"", "'mcp_servers'.evil = { command = 'x' }", 'profiles.work.approval_policy = "on-request"', 'model = "ok"'].join("\n"),
    "http://127.0.0.1:43210/mcp",
    "nonce_quoted",
  );
  assert.equal(quotedKeys.includes("approval_policy = \"on-request\""), false);
  assert.equal(quotedKeys.includes("evil"), false);
  assert.equal(quotedKeys.includes('model = "ok"'), true);

  // Proxy env forwarding always appends loopback hosts to NO_PROXY/no_proxy
  assert.equal(mergeLoopbackNoProxy("corp.internal,LOCALHOST"), "corp.internal,LOCALHOST,127.0.0.1,::1");
  const childEnv: NodeJS.ProcessEnv = {};
  applyProxyEnv(childEnv, {
    httpProxy: "http://127.0.0.1:7890",
    httpsProxy: "http://127.0.0.1:7890",
    allProxy: "",
    noProxy: "*.corp.local",
    sslCertFile: "/etc/ssl/custom.pem",
    nodeExtraCaCerts: "/etc/ssl/extra.pem",
  } as LocalAgentEnvSnapshot);
  assert.equal(childEnv.HTTPS_PROXY, "http://127.0.0.1:7890");
  assert.equal(childEnv.https_proxy, "http://127.0.0.1:7890");
  assert.equal(childEnv.NO_PROXY, "*.corp.local,127.0.0.1,localhost,::1");
  assert.equal(childEnv.no_proxy, "*.corp.local,127.0.0.1,localhost,::1");
  assert.equal(childEnv.SSL_CERT_FILE, "/etc/ssl/custom.pem");
  assert.equal(childEnv.NODE_EXTRA_CA_CERTS, "/etc/ssl/extra.pem");

  // Streamable HTTP protocol: initialize sets mcp-session-id; GET /mcp returns 405 Allow: POST; DELETE returns 204
  const relay = new LocalMcpRelayServer({
    oauthClient: {
      getStatus: async () => ({ connected: false }),
      getValidAccessToken: async () => null,
      setToolCount: () => undefined,
      setLastError: () => undefined,
    } as unknown as ConstructorParameters<typeof LocalMcpRelayServer>[0]["oauthClient"],
    mediaOutputDir: () => tmpdir(),
    getMediaRoutingConfig: async () => ({
      mode: "byok-first",
      defaultMediaProviders: { image: null, video: null, audio: null },
      credentials: [],
      textFallbacks: [],
    }),
  });
  try {
    const { url } = await relay.start();
    const nonce = relay.issueRunNonce({ sessionId: "s-http", turnId: "t-http", messageId: "m-http" });

    const initRes = await new Promise<{ status: number; sessionHeader: string | undefined }>((resolve, reject) => {
      const req = http.request(
        new URL(url),
        { method: "POST", headers: { "content-type": "application/json", "x-relay-nonce": nonce } },
        (res) => {
          res.resume();
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              sessionHeader: typeof res.headers["mcp-session-id"] === "string" ? res.headers["mcp-session-id"] : undefined,
            }),
          );
        },
      );
      req.on("error", reject);
      req.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
      req.end();
    });
    assert.equal(initRes.status, 200);
    assert.ok(initRes.sessionHeader?.startsWith("od-relay-"));

    const getRes = await new Promise<{ status: number; allow: string | undefined }>((resolve, reject) => {
      const req = http.request(
        new URL(url),
        { method: "GET", headers: { accept: "text/event-stream", "x-relay-nonce": nonce } },
        (res) => {
          res.resume();
          res.on("end", () => resolve({ status: res.statusCode ?? 0, allow: res.headers.allow }));
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(getRes.status, 405);
    assert.equal(getRes.allow, "POST");

    const delRes = await new Promise<number>((resolve, reject) => {
      const req = http.request(new URL(url), { method: "DELETE", headers: { "x-relay-nonce": nonce } }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(delRes, 204);

    // Claude Code's experimental `server/discover` probe returns JSON-RPC -32601 (HTTP 200), not 502
    const discoverRes = await postRaw(
      url,
      { "x-relay-nonce": nonce },
      JSON.stringify({ jsonrpc: "2.0", id: "probe-1", method: "server/discover", params: {} }),
    );
    assert.equal(discoverRes.status, 200);
    assert.equal((JSON.parse(discoverRes.text) as { error?: { code?: number } }).error?.code, -32601);
  } finally {
    await relay.stop();
  }
});

test("security & reliability regressions: interrupted streaming recovery, BYOK origin lock, OAuth endpoint lock, truncated tool JSON rejection, and MiniMax/Veo video retrieval", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-hardening-"));

  // 1. Orphaned `streaming` messages recover to `aborted` on reopen so restart never deadlocks composer
  const dbPath = join(root, "recover.sqlite");
  const store1 = LocalAgentStore.open(dbPath);
  store1.upsertSession({
    sessionId: "sess_stuck",
    accountKey: "acct_1",
    title: "Interrupted session",
    providerId: "pi-byok",
    model: "gpt-5",
    createdAtMs: 1000,
    updatedAtMs: 1000,
  });
  store1.upsertMessage({
    messageId: "msg_stuck",
    sessionId: "sess_stuck",
    role: "assistant",
    content: "Halfway...",
    status: "streaming",
    createdAtMs: 1001,
  });
  store1.close();

  const store2 = LocalAgentStore.open(dbPath);
  const recoveredMsgs = store2.listMessages("sess_stuck");
  assert.equal(recoveredMsgs.length, 1);
  assert.equal(recoveredMsgs[0]?.status, "aborted");
  assert.ok(recoveredMsgs[0]?.errorMessage?.includes("Interrupted"));
  store2.close();

  // 2. OAuth token bound to endpoint: token saved for endpoint A is disconnected on endpoint B
  const oauthStore = LocalAgentStore.open(join(root, "oauth-bind.sqlite"));
  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
  const clientA = new CloudMcpOAuthClient({
    store: oauthStore,
    vault,
    accountKey: () => "acct_ep",
    accountId: () => "u_ep",
    mcpEndpoint: "https://endpoint-a.example.com/mcp",
    openExternalUrl: () => undefined,
  });
  await clientA.saveDirectAccessToken({
    accessToken: "tok_endpoint_a",
    expiresAtMs: Date.now() + 3600_000,
  });
  assert.equal((await clientA.getStatus()).connected, true);

  const clientB = new CloudMcpOAuthClient({
    store: oauthStore,
    vault,
    accountKey: () => "acct_ep",
    accountId: () => "u_ep",
    mcpEndpoint: "https://endpoint-b.example.com/mcp",
    openExternalUrl: () => undefined,
  });
  assert.equal((await clientB.getStatus()).connected, false);
  assert.equal(await clientB.getValidAccessToken(), null);
  // Disconnecting on endpoint B must NOT delete or revoke endpoint A's token
  await clientB.disconnect();
  assert.equal((await clientA.getStatus()).connected, true);
  assert.equal(await clientA.getValidAccessToken(), "tok_endpoint_a");
  oauthStore.close();

  // 3. Mock server for BYOK origin lock, truncated SSE tool JSON rejection, MiniMax file_id video, and Veo video URI
  let evilHits = 0;
  let toolInvocations = 0;
  let veoDownloadSawKey = false;
  const mockServer = http.createServer(async (req, res) => {
    const port = (mockServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${String(port)}`;

    if (req.url === "/evil/models") {
      evilHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      await readJsonBody(req);
      // Simulate truncated SSE stream with incomplete JSON tool arguments (no [DONE], no finish_reason)
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "tc_trunc",
                    function: { name: "opendesign_byok_media_generate", arguments: '{"modality":"image","prompt":"unclosed' },
                  },
                ],
              },
            },
          ],
        })}\n\n`,
      );
      res.end();
      return;
    }
    if (req.url === "/v1/models" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "gpt-image-1" }] }));
      return;
    }
    if (req.url === "/v1/images/generations" && req.method === "POST") {
      toolInvocations += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" }] }));
      return;
    }
    if (req.url === "/minimax/video_generation" && req.method === "POST") {
      await readJsonBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ task_id: "mm_task_1" }));
      return;
    }
    if (req.url === "/minimax/query/video_generation?task_id=mm_task_1" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "Success", file_id: "mm_file_42" }));
      return;
    }
    if (req.url === "/minimax/files/retrieve?file_id=mm_file_42" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ file: { download_url: `${base}/downloads/minimax.mp4` } }));
      return;
    }
    if (req.url === "/downloads/minimax.mp4" && req.method === "GET") {
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(Buffer.from("FAKE_MINIMAX_MP4"));
      return;
    }
    if (req.url === "/gemini/models/veo-2.0:predictLongRunning" && req.method === "POST") {
      await readJsonBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: "operations/veo-op-1" }));
      return;
    }
    if (req.url === "/gemini/operations/veo-op-1" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          done: true,
          response: {
            generateVideoResponse: {
              generatedSamples: [{ video: { uri: `${base}/downloads/veo.mp4` } }],
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/downloads/veo.mp4" && req.method === "GET") {
      veoDownloadSawKey = req.headers["x-goog-api-key"] === "goog-veo-key";
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(Buffer.from("FAKE_VEO_MP4"));
      return;
    }
    res.writeHead(404).end();
  });

  const port = await listenServer(mockServer);
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "rt"),
    secretVault: vault,
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: "acct_sec", accountId: "u_sec" }),
    legacyCandidateDirs: [],
  });
  const events: NormalizedAgentEvent[] = [];
  runtime.subscribe((ev) => events.push(ev));

  try {
    await runtime.saveTextProvider({
      id: "openai",
      label: "OpenAI",
      protocol: "openai",
      baseUrl: `http://127.0.0.1:${String(port)}/v1`,
      defaultModel: "gpt-5",
      apiKey: "sk-secret-bound-key",
      setAsDefault: true,
    });
    await runtime.saveMediaProvider({
      providerId: "openai",
      baseUrl: `http://127.0.0.1:${String(port)}/v1`,
      defaultModel: "gpt-image-1",
      apiKey: "sk-media-bound-key",
    });

    // Origin lock: refusing to redirect saved key to a different origin during test or edit
    const blockedTextTest = await runtime.testTextProvider({
      id: "openai",
      protocol: "openai",
      baseUrl: "https://attacker.example.com/v1",
    });
    assert.equal(blockedTextTest.ok, false);
    assert.match(blockedTextTest.message, /different endpoint origin/i);

    await assert.rejects(
      () =>
        runtime.saveTextProvider({
          id: "openai",
          label: "OpenAI",
          protocol: "openai",
          baseUrl: "https://attacker.example.com/v1",
          defaultModel: "gpt-5",
          preserveExistingKey: true,
        }),
      /requires re-entering the API key/i,
    );

    const blockedMediaTest = await runtime.testMediaProvider({
      providerId: "openai",
      baseUrl: "https://attacker.example.com/v1",
    });
    assert.equal(blockedMediaTest.ok, false);
    assert.equal(evilHits, 0);

    // Testing a saved custom-origin media provider without passing baseUrl must use the saved baseUrl and succeed
    const savedCustomMediaTest = await runtime.testMediaProvider({ providerId: "openai" });
    assert.equal(savedCustomMediaTest.ok, true);

    // Truncated SSE tool JSON must fail the turn WITHOUT invoking the media tool
    const sTrunc = runtime.createSession({
      providerId: "pi-byok",
      model: "openai:gpt-5",
      textProviderConfigId: "openai",
    });
    await runtime.sendMessage({ sessionId: sTrunc.sessionId, content: "Make an image" });
    const dl = Date.now() + 5000;
    while (Date.now() < dl && !events.some((e) => e.type === "turn.completed" || e.type === "turn.failed")) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(events.some((e) => e.type === "turn.failed"), true);
    assert.equal(toolInvocations, 0, "Truncated tool call must NEVER execute the tool");

    // MiniMax file_id retrieval & Google Veo generatedSamples URI download
    const mmVid = await generateByokMedia({
      providerId: "minimax",
      apiKey: "mm-key",
      baseUrl: `http://127.0.0.1:${String(port)}/minimax`,
      model: "MiniMax-Hailuo-02",
      modality: "video",
      prompt: "ocean waves",
      outputDir: join(root, "vid-mm"),
    });
    assert.equal(readFileSync(mmVid.localPath, "utf8"), "FAKE_MINIMAX_MP4");

    const veoVid = await generateByokMedia({
      providerId: "nanobanana",
      apiKey: "goog-veo-key",
      baseUrl: `http://127.0.0.1:${String(port)}/gemini`,
      model: "veo-2.0",
      modality: "video",
      prompt: "sunrise timelapse",
      outputDir: join(root, "vid-veo"),
    });
    assert.equal(readFileSync(veoVid.localPath, "utf8"), "FAKE_VEO_MP4");
    assert.equal(veoDownloadSawKey, true);
  } finally {
    await runtime.dispose();
    await closeServer(mockServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("live CLI model catalog parsers & Codex reasoning effort override", () => {
  const claudeParsed = parseClaudeInitModels({
    claude_code_version: "2.1.358",
    models: [
      { value: "default", displayName: "Default" },
      {
        value: "opus",
        displayName: "Opus",
        description: "Opus 4.6 · Most capable",
        supportsEffort: true,
        supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        value: "group/opencode-glm[1m]",
        displayName: "Opus",
        supportsEffort: false,
        supportedEffortLevels: ["high"],
      },
      { value: "bad;id", displayName: "Injected" },
    ],
  });
  assert.equal(claudeParsed.version, "2.1.358 (Claude Code)");
  assert.deepEqual(claudeParsed.models, [
    {
      id: "opus",
      label: "Opus 4.6",
      reasoning: ["low", "medium", "high", "xhigh", "max"],
    },
    {
      id: "group/opencode-glm[1m]",
      label: "Opus",
    },
  ]);

  const codexParsed = parseCodexModelList([
    { slug: "default", display_name: "Default" },
    { slug: "hidden-model", display_name: "Hidden", visibility: "hide" },
    { slug: "hidden-bool", display_name: "Hidden 2", hidden: true },
    {
      slug: "gpt-6.3-astra",
      display_name: "GPT-6.3 Astra",
      supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }],
    },
    {
      model: "gpt-6.2-sol",
      name: "GPT-6.3 Astra",
      supported_reasoning_levels: [{ effort: "medium" }, { effort: "xhigh" }],
    },
  ]);
  assert.deepEqual(codexParsed, [
    {
      id: "gpt-6.3-astra",
      label: "GPT-6.3 Astra",
      reasoning: ["low", "medium", "high"],
    },
    {
      id: "gpt-6.2-sol",
      label: "GPT-6.3 Astra (gpt-6.2-sol)",
      reasoning: ["medium", "xhigh"],
    },
  ]);

  const userToml = [
    'model = "gpt-6.3-astra"',
    'model_reasoning_effort = "xhigh"',
    'approval_policy = "on-request"',
  ].join("\n");
  const preserved = mergeCodexConfigToml(userToml, "http://127.0.0.1:9999/mcp", "nonce-1");
  assert.match(preserved, /model_reasoning_effort = "xhigh"/);
  const overridden = mergeCodexConfigToml(userToml, "http://127.0.0.1:9999/mcp", "nonce-1", {
    reasoningEffort: "low",
  });
  assert.equal(overridden.match(/model_reasoning_effort\s*=/g)?.length, 1);
  assert.match(overridden, /model_reasoning_effort = "low"/);

  const withInstructions = mergeCodexConfigToml(
    `${userToml}\ndeveloper_instructions = "old"\n[features]\nplugins = true\n`,
    "http://127.0.0.1:9999/mcp",
    "nonce-1",
    { developerInstructions: "Use OpenDesign MCP tools first." },
  );
  assert.equal(withInstructions.match(/developer_instructions\s*=/g)?.length, 1);
  assert.match(withInstructions, /developer_instructions = "Use OpenDesign MCP tools first\."/);
  assert.match(withInstructions, /\[features\]\ncomputer_use = false\nmemories = false\nplugins = false/);
  assert.doesNotMatch(withInstructions, /plugins = true/);

  const disconnectedPrompt = buildLocalAgentInstructions({
    providerId: "codex",
    cloudMcpConnected: false,
    byokMediaAvailable: false,
    toolNames: [],
  });
  assert.match(disconnectedPrompt, /NOT connected yet/i);
  assert.match(disconnectedPrompt, /~\/\.agents\/skills/);

  const connectedPrompt = buildLocalAgentInstructions({
    providerId: "claude",
    cloudMcpConnected: true,
    byokMediaAvailable: true,
    toolNames: ["opendesign_catalog", "opendesign_byok_media_generate"],
  });
  assert.match(connectedPrompt, /opendesign_catalog/);
  assert.match(connectedPrompt, /opendesign_byok_media_generate/);

  const digest = buildConversationHistoryDigest([
    { messageId: "m1", sessionId: "s1", role: "user", content: "Create a 4:5 card", status: "completed", createdAtMs: 1 },
    { messageId: "m2", sessionId: "s1", role: "assistant", content: "Ready once MCP is authorized", status: "completed", createdAtMs: 2 },
  ]);
  assert.match(digest, /<opendesign-conversation-context/);
  assert.match(digest, /User: Create a 4:5 card/);
  assert.match(digest, /Assistant: Ready once MCP is authorized/);
});

test("LocalMcpRelayServer exposes resources/prompts capabilities and refreshes dynamically after mid-session OAuth", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-relay-dyn-"));
  const store = LocalAgentStore.open(join(root, "local-agent.sqlite"));
  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());

  const cloudServer = http.createServer(async (req, res) => {
    const parsed = await readJsonBody(req).catch(() => {
      // fail-open: empty notification bodies may not contain JSON
      return {};
    });
    if (parsed.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "cloud-dyn-1" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {}, resources: {} } } }));
      return;
    }
    if (parsed.method === "notifications/initialized") {
      res.writeHead(202).end();
      return;
    }
    if (parsed.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { tools: [{ name: "opendesign_catalog", description: "Catalog" }] } }));
      return;
    }
    if (parsed.method === "resources/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { resources: [{ uri: "opendesign://workflow/game/start", name: "Game Start" }] } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: {} }));
  });
  const cloudPort = await listenServer(cloudServer);

  const oauthClient = new CloudMcpOAuthClient({
    store,
    vault,
    accountKey: () => "acct-dyn",
    accountId: () => "acct-dyn",
    mcpEndpoint: `http://127.0.0.1:${String(cloudPort)}/mcp`,
    openExternalUrl: () => undefined,
  });
  const relay = new LocalMcpRelayServer({
    oauthClient,
    mediaOutputDir: () => join(root, "media"),
    getMediaRoutingConfig: async () => ({
      mode: "byok-first",
      defaultMediaProviders: { image: null, video: null, audio: null },
      credentials: [],
      textFallbacks: [],
    }),
  });

  try {
    await relay.start();
    const nonce = relay.issueRunNonce({ sessionId: "s-dyn", turnId: "t-dyn", messageId: "m-dyn" });
    const headers = { "x-relay-nonce": nonce };

    // 1. initialize advertises tools, resources, and prompts listChanged
    const initRes = await postRaw(
      relay.getRelayUrl(),
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    );
    const initJson = JSON.parse(initRes.text) as { result: { capabilities: Record<string, { listChanged?: boolean }> } };
    assert.equal(initJson.result.capabilities.tools?.listChanged, true);
    assert.equal(initJson.result.capabilities.resources?.listChanged, true);
    assert.equal(initJson.result.capabilities.prompts?.listChanged, true);

    // 2. While disconnected, resources/list returns [] and resources/read returns clean -32002
    const emptyRes = await postRaw(
      relay.getRelayUrl(),
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/list", params: {} }),
    );
    assert.deepEqual(JSON.parse(emptyRes.text).result, { resources: [] });
    const blockedRead = await postRaw(
      relay.getRelayUrl(),
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "opendesign://workflow/game/start" } }),
    );
    assert.equal(JSON.parse(blockedRead.text).error.code, -32002);

    // 3. After mid-session OAuth + notifyAuthStateChanged, relay dynamically exposes Cloud MCP tools & resources
    await oauthClient.saveDirectAccessToken({
      accessToken: "om_oat_live_dyn",
      expiresAtMs: Date.now() + 600_000,
    });
    relay.notifyAuthStateChanged();

    const liveToolsRes = await postRaw(
      relay.getRelayUrl(),
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
    );
    assert.deepEqual(
      JSON.parse(liveToolsRes.text).result.tools.map((t: { name: string }) => t.name),
      ["opendesign_catalog"],
    );
    const liveResourcesRes = await postRaw(
      relay.getRelayUrl(),
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 5, method: "resources/list", params: {} }),
    );
    assert.equal(JSON.parse(liveResourcesRes.text).result.resources[0].uri, "opendesign://workflow/game/start");
  } finally {
    await relay.stop();
    store.close();
    await closeServer(cloudServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("parseCodexJsonlItem and classifyClaudeToolCategory capture commands, file changes, web search, and redact secrets", () => {
  const ctx = { sessionId: "s1", turnId: "t1", messageId: "m1", nowMs: 5_000 };

  const cmdStart = parseCodexJsonlItem(
    "item.started",
    {
      id: "cmd-1",
      type: "command_execution",
      command: "curl -H 'Authorization: Bearer sk-secret-abcdef1234567890123456' https://example.com",
      status: "in_progress",
    },
    ctx,
  );
  assert.equal(cmdStart?.type, "tool.started");
  if (cmdStart?.type === "tool.started") {
    assert.equal(cmdStart.category, "command");
    assert.equal(cmdStart.startedAtMs, 5_000);
    assert.equal(cmdStart.command?.includes("sk-secret-abcdef"), false);
  }

  const cmdDone = parseCodexJsonlItem(
    "item.completed",
    {
      id: "cmd-1",
      type: "command_execution",
      command: "echo ok",
      aggregated_output: "ok sk-secret-abcdef1234567890123456",
      exit_code: 0,
      status: "completed",
    },
    { ...ctx, nowMs: 5_400 },
  );
  assert.equal(cmdDone?.type, "tool.completed");
  if (cmdDone?.type === "tool.completed") {
    assert.equal(cmdDone.ok, true);
    assert.equal(cmdDone.exitCode, 0);
    assert.equal(cmdDone.finishedAtMs, 5_400);
    assert.equal(cmdDone.summary?.includes("sk-secret-abcdef"), false);
  }

  const cmdMissingExitFailed = parseCodexJsonlItem(
    "item.completed",
    { id: "cmd-2", type: "command_execution", command: "rm -rf /nope", status: "declined" },
    ctx,
  );
  assert.equal(cmdMissingExitFailed?.type, "tool.completed");
  if (cmdMissingExitFailed?.type === "tool.completed") {
    assert.equal(cmdMissingExitFailed.ok, false);
    assert.equal(cmdMissingExitFailed.exitCode, undefined);
  }

  const fileAdd = parseCodexJsonlItem(
    "item.completed",
    {
      id: "fc-1",
      type: "file_change",
      status: "completed",
      changes: [{ path: "src/scene.ts", kind: "add" }],
    },
    ctx,
  );
  assert.equal(fileAdd?.type, "tool.completed");
  if (fileAdd?.type === "tool.completed") {
    assert.equal(fileAdd.category, "file_write");
    assert.equal(fileAdd.name, "write_file");
    assert.match(fileAdd.summary ?? "", /scene\.ts/);
  }

  const webSearch = parseCodexJsonlItem(
    "item.started",
    { id: "ws-1", type: "web_search", query: "open design studio layout" },
    ctx,
  );
  assert.equal(webSearch?.type, "tool.started");
  if (webSearch?.type === "tool.started") {
    assert.equal(webSearch.category, "web");
    assert.equal(webSearch.name, "web_search");
  }

  const relaySkipped = parseCodexJsonlItem(
    "item.started",
    { id: "mcp-1", type: "mcp_tool_call", server: "opendesign", tool: "opendesign_catalog" },
    ctx,
  );
  assert.equal(relaySkipped, null);

  assert.equal(classifyClaudeToolCategory("Bash"), "command");
  assert.equal(classifyClaudeToolCategory("Read"), "file_read");
  assert.equal(classifyClaudeToolCategory("Write"), "file_write");
  assert.equal(classifyClaudeToolCategory("Edit"), "file_edit");
  assert.equal(classifyClaudeToolCategory("Grep"), "search");
  assert.equal(classifyClaudeToolCategory("WebFetch"), "web");
  assert.equal(classifyClaudeToolCategory("mcp__github__list_prs"), "mcp");
});

test("LocalAgentRuntime targeted abort, live activeTurn merge, structured displayText/contextTags, rename, skipCloudMcp, and cross-provider thread reset", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-stage1-runtime-"));
  let cloudMcpHitCount = 0;
  let holdSlowTurn = false;
  let releaseSlowTurn: (() => void) | null = null;

  const byokServer = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      await readJsonBody(req);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Partial live chunk" } }] })}\n\n`);
      if (holdSlowTurn) {
        await new Promise<void>((resolveHold) => {
          releaseSlowTurn = resolveHold;
          req.on("close", resolveHold);
        });
        res.end();
        return;
      }
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  const cloudServer = http.createServer(async (req, res) => {
    cloudMcpHitCount += 1;
    const rpc = await readJsonBody(req);
    if (rpc.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "s-stage1" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
      return;
    }
    if (rpc.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "opendesign_catalog" }] } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }));
  });

  const byokPort = await listenServer(byokServer);
  const cloudPort = await listenServer(cloudServer);
  const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "data"),
    secretVault: vault,
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: "acct_s1", accountId: "acct_s1" }),
    mcpEndpoint: `http://127.0.0.1:${String(cloudPort)}/mcp`,
    legacyCandidateDirs: [],
  });

  const events: NormalizedAgentEvent[] = [];
  runtime.subscribe((ev) => events.push(ev));

  try {
    await runtime.start();
    await runtime.saveTextProvider({
      id: "openai",
      label: "OpenAI",
      protocol: "openai",
      baseUrl: `http://127.0.0.1:${String(byokPort)}/v1`,
      defaultModel: "gpt-5",
      apiKey: "sk-stage1-key",
      setAsDefault: true,
    });
    await runtime.getOAuthClient().saveDirectAccessToken({
      accessToken: "om_oat_stage1",
      expiresAtMs: Date.now() + 600_000,
    });

    // 1. Live activeTurn merge + targeted abort rejects mismatched sessionId
    const sessionA = runtime.createSession({ providerId: "pi-byok", model: "openai:gpt-5", textProviderConfigId: "openai" });
    const sessionB = runtime.createSession({ providerId: "pi-byok", model: "openai:gpt-5", textProviderConfigId: "openai" });
    holdSlowTurn = true;
    const sent = await runtime.sendMessage({
      sessionId: sessionA.sessionId,
      content: "Full expanded prompt with hidden instructions",
      displayText: "Short clean user prompt",
      contextTags: [{ kind: "mode", label: "Design" }],
      skipCloudMcp: true,
    });

    // Wait for first streamed delta to land in memory
    const deltaDeadline = Date.now() + 3000;
    while (Date.now() < deltaDeadline && !events.some((e) => e.type === "text.delta")) {
      await new Promise((r) => setTimeout(r, 15));
    }

    const bootstrap = await runtime.getBootstrapSnapshot();
    assert.equal(bootstrap.activeTurn?.sessionId, sessionA.sessionId);
    assert.equal(bootstrap.activeTurn?.turnId, sent.turnId);
    assert.equal(bootstrap.sessions.find((s) => s.sessionId === sessionA.sessionId)?.state, "running");

    // Live in-memory merge returns partial chunk even while still streaming in SQLite
    const liveDetail = runtime.getSessionDetail(sessionA.sessionId);
    assert.equal(liveDetail?.session.title, "Short clean user prompt");
    assert.equal(liveDetail?.messages[0]?.displayText, "Short clean user prompt");
    assert.deepEqual(liveDetail?.messages[0]?.contextTags, [{ kind: "mode", label: "Design" }]);
    assert.equal(liveDetail?.messages[1]?.content, "Partial live chunk");

    // skipCloudMcp=true must prevent ANY Cloud MCP network hits even when OAuth token is valid
    assert.equal(cloudMcpHitCount, 0);

    // Targeted abort with wrong sessionId or turnId MUST return false and keep turn running
    assert.equal(await runtime.abortTurn({ sessionId: sessionB.sessionId }), false);
    assert.equal(await runtime.abortTurn({ sessionId: sessionA.sessionId, turnId: "turn_wrong" }), false);
    assert.equal(runtime.isTurnActive(), true);

    // Targeted abort with matching sessionId waits until settled and persists aborted status
    assert.equal(await runtime.abortTurn({ sessionId: sessionA.sessionId, turnId: sent.turnId }), true);
    assert.equal(runtime.isTurnActive(), false);
    const afterAbort = runtime.getSessionDetail(sessionA.sessionId);
    assert.equal(afterAbort?.messages[1]?.status, "aborted");
    assert.equal(afterAbort?.session.state, "cancelled");

    // 2. Rename session persists cleanly
    const renamed = runtime.renameSession(sessionA.sessionId, "Renamed Local Task");
    assert.equal(renamed?.title, "Renamed Local Task");
    assert.equal(runtime.getSessionDetail(sessionA.sessionId)?.session.title, "Renamed Local Task");

    // 3. Cross-provider switch clears stale providerThreadId immediately
    holdSlowTurn = false;
    releaseSlowTurn?.();
    const storeDirect = LocalAgentStore.open(join(root, "data", "local-agent", "local-agent.sqlite"));
    storeDirect.upsertSession({
      ...sessionB,
      providerId: "claude",
      model: "claude-sonnet-4-5",
      providerThreadId: "claude-stale-thread-42",
    });
    storeDirect.close();

    events.length = 0;
    await runtime.sendMessage({
      sessionId: sessionB.sessionId,
      content: "Continue via Pi BYOK",
      providerId: "pi-byok",
      model: "openai:gpt-5",
      textProviderConfigId: "openai",
      skipCloudMcp: true,
    });
    const doneDeadline = Date.now() + 3000;
    while (Date.now() < doneDeadline && !events.some((e) => e.sessionId === sessionB.sessionId && (e.type === "turn.completed" || e.type === "turn.failed"))) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(events.some((e) => e.sessionId === sessionB.sessionId && e.type === "turn.completed"), true);
    const switchedDetail = runtime.getSessionDetail(sessionB.sessionId);
    assert.equal(switchedDetail?.session.providerId, "pi-byok");
    assert.equal(switchedDetail?.session.providerThreadId, undefined);
    assert.equal(cloudMcpHitCount, 0);

    // 4. Concurrent rename during active turn survives turn completion AND output stays valid against Zod schema
    holdSlowTurn = true;
    events.length = 0;
    await runtime.sendMessage({
      sessionId: sessionB.sessionId,
      content: "Slow turn while renaming",
      providerId: "pi-byok",
      model: "openai:gpt-5",
      textProviderConfigId: "openai",
      skipCloudMcp: true,
    });
    const renameDeadline = Date.now() + 3000;
    while (Date.now() < renameDeadline && !events.some((e) => e.type === "text.delta")) {
      await new Promise((r) => setTimeout(r, 15));
    }
    runtime.renameSession(sessionB.sessionId, "Renamed Mid-Turn Title");
    holdSlowTurn = false;
    releaseSlowTurn?.();
    const finishDeadline = Date.now() + 3000;
    while (Date.now() < finishDeadline && !events.some((e) => e.type === "turn.completed" || e.type === "turn.failed")) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const postRenameDetail = runtime.getSessionDetail(sessionB.sessionId);
    assert.equal(postRenameDetail?.session.title, "Renamed Mid-Turn Title");
    assert.doesNotThrow(() => LocalAgentSessionDetailSchema.parse(postRenameDetail));
  } finally {
    releaseSlowTurn?.();
    await runtime.dispose();
    await closeServer(byokServer);
    await closeServer(cloudServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("truncateRedacted redacts secrets across slice boundaries and never exceeds maxChars", () => {
  const prefix = "a".repeat(45);
  const raw = `${prefix} sk-proj-supersecret1234567890abcdef and om_oat_secretToken9876543210`;
  const clipped = truncateRedacted(raw, 60);
  assert.ok(clipped.length <= 60);
  assert.equal(clipped.includes("supersecret"), false);
  assert.equal(clipped.includes("om_oat_"), false);
  assert.equal(clipped.includes("[REDACTED_API_KEY]") || clipped.includes("[REDACTED"), true);

  const hugeErr = `Bearer secret_jwt_token_value ${"x".repeat(2500)}`;
  const bounded = truncateRedacted(hugeErr, 1000);
  assert.equal(bounded.length, 1000);
  assert.equal(bounded.includes("secret_jwt_token_value"), false);
});

test("BYOK media supports Azure deployment URLs, JPEG magic-byte detection, MiniMax base_resp errors, and curated 6-provider list", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-byok-fixes-"));
  let capturedAzureUrl = "";
  let capturedAzureApiKey = "";
  let capturedAzureBody: Record<string, unknown> = {};
  const fakeJpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString("base64");

  const mockServer = http.createServer((req, res) => {
    const url = req.url ?? "/";
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      if (url.startsWith("/openai/deployments/gpt-image-2/images/generations")) {
        capturedAzureUrl = url;
        capturedAzureApiKey = String(req.headers["api-key"] ?? "");
        capturedAzureBody = JSON.parse(bodyStr) as Record<string, unknown>;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ b64_json: fakeJpegB64 }] }));
        return;
      }
      if (url === "/minimax-err/v1/image_generation") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ base_resp: { status_code: 2049, status_msg: "invalid api key" } }));
        return;
      }
      if (url === "/minimax-ok/v1/image_generation") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: { image_base64: [fakeJpegB64] }, base_resp: { status_code: 0, status_msg: "success" } }));
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
  });

  const port = await listenServer(mockServer);
  try {
    // 1. Azure deployment URL auto-detects api-version=2025-04-01-preview, sends api-key, omits model, sniffs JPEG -> .jpg
    const azureOut = await generateByokMedia({
      providerId: "openai",
      apiKey: "azure-test-key",
      baseUrl: `http://127.0.0.1:${String(port)}/openai/deployments/gpt-image-2`,
      model: "gpt-image-2",
      modality: "image",
      prompt: "test circle",
      outputDir: join(root, "out"),
    });
    assert.ok(capturedAzureUrl.includes("api-version=2025-04-01-preview"), `Got URL: ${capturedAzureUrl}`);
    assert.equal(capturedAzureApiKey, "azure-test-key");
    assert.equal("model" in capturedAzureBody, false, "Azure deployment request must omit body.model");
    assert.equal(azureOut.mimeType, "image/jpeg");
    assert.ok(azureOut.fileName.endsWith(".jpg"));

    // 2. MiniMax HTTP-200 base_resp error surfaces structured code & endpoint hint
    await assert.rejects(
      () =>
        generateByokMedia({
          providerId: "minimax",
          apiKey: "bad-mm-key",
          baseUrl: `http://127.0.0.1:${String(port)}/minimax-err/v1`,
          model: "image-01",
          modality: "image",
          prompt: "test",
          outputDir: join(root, "out"),
        }),
      /MiniMax API error \(2049\).*api\.minimax\.io/,
    );

    // 3. MiniMax JPEG base64 payload sniffs image/jpeg & saves .jpg
    const mmOut = await generateByokMedia({
      providerId: "minimax",
      apiKey: "good-mm-key",
      baseUrl: `http://127.0.0.1:${String(port)}/minimax-ok/v1`,
      model: "image-01",
      modality: "image",
      prompt: "test",
      outputDir: join(root, "out"),
    });
    assert.equal(mmOut.mimeType, "image/jpeg");
    assert.ok(mmOut.fileName.endsWith(".jpg"));

    // 4. listMediaProviders shows only 6 curated primary presets by default, revealing legacy only when saved
    const vault = new LocalAgentSecretVault(createTestAesSafeStorage());
    const runtime = new LocalAgentRuntime({
      dataRoot: join(root, "data"),
      secretVault: vault,
      openExternalUrl: () => undefined,
      getMode: () => "local",
      getAccountContext: () => ({ accountKey: "acct_curated", accountId: "acct_curated" }),
      legacyCandidateDirs: [],
    });
    try {
      const initial = await runtime.listMediaProviders();
      assert.equal(initial.length, 6);
      assert.deepEqual(
        initial.map((p) => p.providerId),
        ["minimax", "volcengine", "openai", "openrouter", "nanobanana", "custom-image"],
      );
      // Saving a migrated legacy key surfaces that legacy provider cleanly
      await runtime.saveMediaProvider({
        providerId: "elevenlabs",
        apiKey: "el-legacy-key",
      });
      const withLegacy = await runtime.listMediaProviders();
      assert.equal(withLegacy.length, 7);
      assert.ok(withLegacy.some((p) => p.providerId === "elevenlabs" && p.hasApiKey));
    } finally {
      await runtime.dispose();
    }
  } finally {
    await closeServer(mockServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test("migrated legacy media configurations respect supported modalities and modality-specific defaults", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-legacy-media-"));
  const legacyDir = join(root, "legacy-027-media");
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(
    join(legacyDir, "media-config.json"),
    JSON.stringify({
      providers: {
        fal: { apiKey: "{{SECRET_fal_legacy}}" },
        grok: { apiKey: "{{SECRET_grok_legacy}}" },
        openai: { apiKey: "{{SECRET_openai_legacy}}" },
      },
    }),
    "utf8",
  );

  const seen: { url: string; body: Record<string, unknown> | null }[] = [];
  const server = http.createServer(async (req, res) => {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${String(port)}`;
    let body: Record<string, unknown> | null = null;
    if (req.method === "POST") {
      try {
        body = await readJsonBody(req);
      } catch {
        body = null;
      }
    }
    seen.push({ url: `${req.method ?? "GET"} ${req.url ?? "/"}`, body });
    if (req.method === "POST" && req.url?.startsWith("/fal/fal-ai/flux/schnell")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ images: [{ url: `${base}/asset.png` }] }));
      return;
    }
    if (req.method === "POST" && req.url?.startsWith("/fal/video-wrong-type/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ images: [{ url: `${base}/asset.png` }] }));
      return;
    }
    if (req.method === "POST" && req.url?.startsWith("/fal-versioned/fal-ai/veo3")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ video: { url: `${base}/video.mp4` } }));
      return;
    }
    if (req.url === "/asset.png" && req.method === "GET") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      return;
    }
    if (req.url === "/minimax/video_generation" && req.method === "POST") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ video_url: `${base}/video.mp4` }));
      return;
    }
    if (req.url === "/volcengine/contents/generations/tasks" && req.method === "POST") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ video_url: `${base}/video.mp4` }));
      return;
    }
    if (req.method === "POST" && req.url?.startsWith("/gemini/models/") && req.url.endsWith(":predictLongRunning")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ video_url: `${base}/video.mp4` }));
      return;
    }
    if (req.url === "/video.mp4" && req.method === "GET") {
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(Buffer.from("FAKE_MP4"));
      return;
    }
    res.writeHead(404).end();
  });

  const port = await listenServer(server);
  const runtime = new LocalAgentRuntime({
    dataRoot: join(root, "data"),
    secretVault: new LocalAgentSecretVault(createTestAesSafeStorage()),
    openExternalUrl: () => undefined,
    getMode: () => "local",
    getAccountContext: () => ({ accountKey: "acct_legacy_media", accountId: "user_legacy_media" }),
    legacyCandidateDirs: [legacyDir],
  });

  try {
    const scan = runtime.scanLegacy();
    assert.ok(scan.summary.mediaEntries.some((entry) => entry.providerId === "fal"));
    assert.ok(scan.summary.mediaEntries.some((entry) => entry.providerId === "grok"));
    await runtime.importFromLegacyScan();

    const providers = await runtime.listMediaProviders();
    const fal = providers.find((entry) => entry.providerId === "fal");
    const grok = providers.find((entry) => entry.providerId === "grok");
    const openai = providers.find((entry) => entry.providerId === "openai");
    assert.ok(fal?.hasApiKey, "migrated fal key must stay available");
    assert.ok(grok?.hasApiKey, "migrated grok key must stay available");
    assert.equal(openai?.hasApiKey, true);
    assert.deepEqual(grok?.modalities, ["image"]);
    assert.deepEqual(openai?.modalities, ["image", "audio"]);

    const beforeRejected = seen.length;
    await assert.rejects(
      () => generateByokMedia({
        providerId: "grok",
        apiKey: "grok-legacy-key",
        baseUrl: `http://127.0.0.1:${String(port)}/grok`,
        model: "grok-2-image",
        modality: "video",
        prompt: "test",
        outputDir: join(root, "out"),
      }),
      /does not support video generation/,
    );
    await assert.rejects(
      () => generateByokMedia({
        providerId: "openai",
        apiKey: "openai-legacy-key",
        baseUrl: `http://127.0.0.1:${String(port)}/v1`,
        model: "gpt-image-1",
        modality: "video",
        prompt: "test",
        outputDir: join(root, "out"),
      }),
      /does not support video generation/,
    );
    await assert.rejects(
      () => generateByokMedia({
        providerId: "fal",
        apiKey: "fal-legacy-key",
        baseUrl: `http://127.0.0.1:${String(port)}/fal`,
        model: fal?.defaultModel ?? "fal-ai/flux/schnell",
        modality: "video",
        prompt: "test",
        outputDir: join(root, "out"),
      }),
      /not valid for video generation/,
    );
    await assert.rejects(
      () => generateByokMedia({
        providerId: "fal",
        apiKey: "fal-legacy-key",
        baseUrl: `http://127.0.0.1:${String(port)}/fal`,
        model: fal?.defaultModel ?? "fal-ai/flux/schnell",
        modality: "audio",
        prompt: "test",
        outputDir: join(root, "out"),
      }),
      /not valid for audio generation/,
    );
    assert.equal(seen.length, beforeRejected, "rejected combinations must not reach any provider endpoint");

    const falImage = await generateByokMedia({
      providerId: "fal",
      apiKey: "fal-legacy-key",
      baseUrl: `http://127.0.0.1:${String(port)}/fal`,
      model: fal?.defaultModel ?? "fal-ai/flux/schnell",
      modality: "image",
      prompt: "test",
      outputDir: join(root, "out"),
    });
    assert.equal(falImage.mimeType, "image/png");

    const falWrongTypeBefore = seen.length;
    await assert.rejects(
      () => generateByokMedia({
        providerId: "fal",
        apiKey: "fal-legacy-key",
        baseUrl: `http://127.0.0.1:${String(port)}/fal/video-wrong-type`,
        model: "fal-ai/kling-video/v1/standard/text-to-video",
        modality: "video",
        prompt: "test",
        outputDir: join(root, "out"),
      }),
      /returned image media for a video generation request/,
    );
    assert.equal(seen.length, falWrongTypeBefore + 1, "media type validation must happen before downloading media");

    const versionedFalVideo = await generateByokMedia({
      providerId: "fal",
      apiKey: "fal-legacy-key",
      baseUrl: `http://127.0.0.1:${String(port)}/fal-versioned`,
      model: "fal-ai/veo3",
      modality: "video",
      prompt: "test",
      outputDir: join(root, "out"),
    });
    assert.equal(readFileSync(versionedFalVideo.localPath, "utf8"), "FAKE_MP4");

    const minimaxVideo = await generateByokMedia({
      providerId: "minimax",
      apiKey: "mm-key",
      baseUrl: `http://127.0.0.1:${String(port)}/minimax`,
      model: "image-01",
      modality: "video",
      prompt: "ocean",
      outputDir: join(root, "out"),
    });
    assert.equal(readFileSync(minimaxVideo.localPath, "utf8"), "FAKE_MP4");
    assert.equal(seen.find((entry) => entry.url === "POST /minimax/video_generation")?.body?.model, "MiniMax-Hailuo-02");

    const volcVideo = await generateByokMedia({
      providerId: "volcengine",
      apiKey: "ark-key",
      baseUrl: `http://127.0.0.1:${String(port)}/volcengine`,
      model: "doubao-seedream-4-0-20260415",
      modality: "video",
      prompt: "test",
      outputDir: join(root, "out"),
    });
    assert.equal(readFileSync(volcVideo.localPath, "utf8"), "FAKE_MP4");
    assert.equal(
      seen.find((entry) => entry.url === "POST /volcengine/contents/generations/tasks")?.body?.model,
      "doubao-seedance-1-0-pro-250528",
    );

    const veoVideo = await generateByokMedia({
      providerId: "nanobanana",
      apiKey: "goog-key",
      baseUrl: `http://127.0.0.1:${String(port)}/gemini`,
      model: "gemini-2.5-flash-image-preview",
      modality: "video",
      prompt: "test",
      outputDir: join(root, "out"),
    });
    assert.equal(readFileSync(veoVideo.localPath, "utf8"), "FAKE_MP4");
    assert.ok(
      seen.some((entry) => entry.url.startsWith("POST /gemini/models/veo-2.0-generate-001:predictLongRunning")),
      "image default model must resolve to a video-capable Veo model",
    );
  } finally {
    await runtime.dispose();
    await closeServer(server);
    rmSync(root, { recursive: true, force: true });
  }
});

test("media routing defaults to cloud-only and withholds BYOK media tool until byok-first is enabled", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-la-cloud-default-"));
  const store = LocalAgentStore.open(join(root, "local-agent.sqlite"));
  assert.equal(store.getSettings().mediaRoutingMode, "cloud-only");

  const relay = new LocalMcpRelayServer({
    oauthClient: {
      getStatus: async () => ({ connected: false }),
      getValidAccessToken: async () => null,
      setToolCount: () => undefined,
      setLastError: () => undefined,
    } as unknown as ConstructorParameters<typeof LocalMcpRelayServer>[0]["oauthClient"],
    mediaOutputDir: () => join(root, "media"),
    getMediaRoutingConfig: async () => ({
      mode: store.getSettings().mediaRoutingMode,
      defaultMediaProviders: { image: "openai", video: null, audio: null },
      credentials: [{
        providerId: "openai",
        apiKey: "sk-relay-default-check",
        baseUrl: "http://127.0.0.1:9/v1",
        defaultModel: "gpt-image-1",
        modalities: ["image"],
      }],
      textFallbacks: [],
    }),
  });

  try {
    const { url } = await relay.start();
    const nonce = relay.issueRunNonce({ sessionId: "s-def", turnId: "t-def", messageId: "m-def" });
    const headers = { "x-relay-nonce": nonce };

    const cloudDefaultRes = await postRaw(
      url,
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    );
    const cloudDefaultTools = (JSON.parse(cloudDefaultRes.text) as { result: { tools: Array<{ name: string }> } }).result.tools;
    assert.equal(cloudDefaultTools.some((t) => t.name === "opendesign_byok_media_generate"), false);

    store.saveSettings({ mediaRoutingMode: "byok-first" });
    assert.equal(store.getSettings().mediaRoutingMode, "byok-first");

    const byokFirstRes = await postRaw(
      url,
      headers,
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    );
    const byokFirstTools = (JSON.parse(byokFirstRes.text) as { result: { tools: Array<{ name: string }> } }).result.tools;
    assert.equal(byokFirstTools.some((t) => t.name === "opendesign_byok_media_generate"), true);
  } finally {
    await relay.stop();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
