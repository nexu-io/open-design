import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { defineCapability } from "@open-design/bridge-contract";
import {
  ViewRateLimiter,
  authorizeCapabilityCall,
  consumeAuthorizedCall,
  createInitialLocalAgentTurnState,
  reduceLocalAgentEvent,
  requestLocalAgentAbort,
  resolveMediaRoute,
  shouldAbortLocalAgentOnSessionChange,
  type AuthorizedCall,
} from "@open-design/desktop-core";

test("reduceLocalAgentEvent reduces streaming turn lifecycle accurately", () => {
  let state = createInitialLocalAgentTurnState();
  state = reduceLocalAgentEvent(state, {
    type: "turn.started",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
    providerId: "pi-byok",
  });
  assert.equal(state.phase, "running");

  state = reduceLocalAgentEvent(state, {
    type: "reasoning.delta",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
    delta: "Checking BYOK route...",
  });
  state = reduceLocalAgentEvent(state, {
    type: "tool.started",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
    callId: "c1",
    name: "opendesign_byok_media_generate",
    route: "byok-media",
    providerId: "volcengine",
  });
  state = reduceLocalAgentEvent(state, {
    type: "tool.completed",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
    callId: "c1",
    ok: true,
    route: "byok-media",
    providerId: "volcengine",
    artifact: {
      id: "art1",
      kind: "image",
      title: "volcengine image",
      route: "byok-media",
      providerId: "volcengine",
    },
  });
  state = reduceLocalAgentEvent(state, {
    type: "text.delta",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
    delta: "Image ready!",
  });
  state = reduceLocalAgentEvent(state, {
    type: "preview.ready",
    sessionId: "s1",
    turnId: "t1",
    studio: "game",
    projectId: "proj1",
    studioUrl: "https://apps.open-design.ai/game/proj1",
  });
  assert.equal(state.text, "Image ready!");
  assert.equal(state.reasoning, "Checking BYOK route...");
  assert.equal(state.toolCalls.length, 1);
  assert.equal(state.artifacts.length, 2);
  assert.equal(state.lastPreviewUrl, "https://apps.open-design.ai/game/proj1");

  const aborting = requestLocalAgentAbort(state);
  assert.equal(aborting.phase, "aborting");

  state = reduceLocalAgentEvent(state, {
    type: "turn.completed",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
  });
  assert.equal(state.phase, "idle");
});

test("reduceLocalAgentEvent upserts completion-only tools and converges running tools on terminal turn events", () => {
  let state = createInitialLocalAgentTurnState();
  state = reduceLocalAgentEvent(state, {
    type: "turn.started",
    sessionId: "s2",
    turnId: "t2",
    messageId: "m2",
    providerId: "codex",
  });
  state = reduceLocalAgentEvent(state, {
    type: "tool.started",
    sessionId: "s2",
    turnId: "t2",
    messageId: "m2",
    callId: "cmd_1",
    name: "bash",
    category: "command",
    command: "ls -la",
    route: "local",
    startedAtMs: 1_000,
  });
  // Completion-only event (e.g. Codex file_change) without prior tool.started
  state = reduceLocalAgentEvent(state, {
    type: "tool.completed",
    sessionId: "s2",
    turnId: "t2",
    messageId: "m2",
    callId: "file_1",
    ok: true,
    name: "edit_file",
    category: "file_edit",
    summary: "update src/app.ts",
    route: "local",
    finishedAtMs: 1_250,
  });

  assert.equal(state.toolCalls.length, 2);
  assert.equal(state.toolCalls[0]?.command, "ls -la");
  assert.equal(state.toolCalls[0]?.status, "running");
  assert.equal(state.toolCalls[1]?.callId, "file_1");
  assert.equal(state.toolCalls[1]?.category, "file_edit");
  assert.equal(state.toolCalls[1]?.status, "completed");

  // Turn completion converges any dangling running tool to completed
  state = reduceLocalAgentEvent(state, {
    type: "turn.completed",
    sessionId: "s2",
    turnId: "t2",
    messageId: "m2",
  });
  assert.equal(state.toolCalls[0]?.status, "completed");

  // Failed turn converges dangling running tool to failed
  state = reduceLocalAgentEvent(state, {
    type: "turn.started",
    sessionId: "s2",
    turnId: "t3",
    messageId: "m3",
    providerId: "codex",
  });
  state = reduceLocalAgentEvent(state, {
    type: "tool.started",
    sessionId: "s2",
    turnId: "t3",
    messageId: "m3",
    callId: "cmd_2",
    name: "bash",
    category: "command",
    command: "sleep 10",
    startedAtMs: 2_000,
  });
  state = reduceLocalAgentEvent(state, {
    type: "turn.failed",
    sessionId: "s2",
    turnId: "t3",
    messageId: "m3",
    code: "ABORTED",
    message: "Turn aborted",
  });
  assert.equal(state.toolCalls[0]?.status, "failed");
});

test("shouldAbortLocalAgentOnSessionChange enforces fail-closed account circuit breaker", () => {
  assert.equal(
    shouldAbortLocalAgentOnSessionChange({
      previousAccountId: "acc_a",
      nextAccountId: "acc_a",
      nextSessionPhase: "Active",
    }),
    false,
  );
  assert.equal(
    shouldAbortLocalAgentOnSessionChange({
      previousAccountId: "acc_a",
      nextAccountId: "acc_b",
      nextSessionPhase: "Active",
    }),
    true,
  );
  assert.equal(
    shouldAbortLocalAgentOnSessionChange({
      previousAccountId: "acc_a",
      nextAccountId: "acc_a",
      nextSessionPhase: "Draining",
    }),
    true,
  );
  assert.equal(
    shouldAbortLocalAgentOnSessionChange({
      previousAccountId: "acc_a",
      nextAccountId: "acc_a",
      nextSessionPhase: "Hydrating",
    }),
    true,
  );
  assert.equal(
    shouldAbortLocalAgentOnSessionChange({
      previousAccountId: "acc_a",
      nextAccountId: null,
      nextSessionPhase: "SignedOut",
    }),
    true,
  );
});

test("resolveMediaRoute prioritizes explicit BYOK, modality default, text fallback, then Cloud MCP", () => {
  const configuredMedia = [
    { providerId: "openai" as const, baseUrl: "https://api.openai.com/v1", modalities: ["image" as const, "audio" as const], hasApiKey: true },
    { providerId: "volcengine" as const, baseUrl: "https://ark.cn-beijing.volces.com/api/v3", modalities: ["image" as const, "video" as const], hasApiKey: true },
  ];

  // 1. Default provider for modality wins
  const d1 = resolveMediaRoute({
    modality: "image",
    routingMode: "byok-first",
    defaultProviderByModality: { image: "volcengine", video: null, audio: null },
    configuredMedia,
    configuredText: [],
    cloudMcpConnected: true,
  });
  assert.equal(d1.target, "byok");
  if (d1.target === "byok") assert.equal(d1.providerId, "volcengine");

  // 2. Cloud-only policy routes to Cloud MCP
  const d2 = resolveMediaRoute({
    modality: "image",
    routingMode: "cloud-only",
    defaultProviderByModality: { image: "volcengine", video: null, audio: null },
    configuredMedia,
    configuredText: [],
    cloudMcpConnected: true,
  });
  assert.deepEqual(d2, { target: "cloud-mcp", reason: "cloud-only-policy" });

  // 3. Text BYOK fallback routes OpenAI text key to openai image/audio when no media slot configured
  const d3 = resolveMediaRoute({
    modality: "image",
    routingMode: "byok-first",
    defaultProviderByModality: { image: null, video: null, audio: null },
    configuredMedia: [],
    configuredText: [{ id: "openai", protocol: "openai", baseUrl: "https://api.openai.com/v1", hasApiKey: true, isDefault: true }],
    cloudMcpConnected: false,
  });
  assert.equal(d3.target, "byok");
  if (d3.target === "byok") {
    assert.equal(d3.providerId, "openai");
    assert.equal(d3.keySource, "text-fallback");
  }

  // 4. Fallback to Cloud MCP when no local BYOK key exists
  const d4 = resolveMediaRoute({
    modality: "video",
    routingMode: "byok-first",
    defaultProviderByModality: { image: null, video: null, audio: null },
    configuredMedia: [],
    configuredText: [],
    cloudMcpConnected: true,
  });
  assert.deepEqual(d4, { target: "cloud-mcp", reason: "no-local-byok-for-modality" });

  // 5. Unavailable when neither local BYOK nor Cloud MCP is connected
  const d5 = resolveMediaRoute({
    modality: "video",
    routingMode: "byok-first",
    defaultProviderByModality: { image: null, video: null, audio: null },
    configuredMedia: [],
    configuredText: [],
    cloudMcpConnected: false,
  });
  assert.equal(d5.target, "unavailable");

  // 6. Text-only OpenAI-compatible providers (e.g. Kimi, Zhipu) must NOT hijack image routing to OpenAI
  const d6 = resolveMediaRoute({
    modality: "image",
    routingMode: "byok-first",
    defaultProviderByModality: { image: null, video: null, audio: null },
    configuredMedia: [],
    configuredText: [
      { id: "kimi", protocol: "openai", baseUrl: "https://api.moonshot.cn/v1", hasApiKey: true, isDefault: true },
    ],
    cloudMcpConnected: true,
  });
  assert.deepEqual(d6, { target: "cloud-mcp", reason: "no-local-byok-for-modality" });

  // 7. MiniMax OpenAI-compatible text key maps cleanly to native minimax media fallback
  const d7 = resolveMediaRoute({
    modality: "image",
    routingMode: "byok-first",
    defaultProviderByModality: { image: null, video: null, audio: null },
    configuredMedia: [],
    configuredText: [
      { id: "minimax", protocol: "openai", baseUrl: "https://api.minimax.io/v1", hasApiKey: true, isDefault: true },
    ],
    cloudMcpConnected: true,
  });
  assert.equal(d7.target, "byok");
  if (d7.target === "byok") {
    assert.equal(d7.providerId, "minimax");
    assert.equal(d7.keySource, "text-fallback");
  }
});

test("authorizeCapabilityCall admits local-agent-workbench ONLY from od-local://workbench", () => {
  const cap = defineCapability<Record<string, never>, { ok: boolean }, AuthorizedCall<Record<string, never>>>(
    {
      name: "localAgent.ping",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({}),
      outputSchema: z.strictObject({ ok: z.boolean() }),
      handle: async () => ({ ok: true }),
    },
    consumeAuthorizedCall,
  );
  const limiter = new ViewRateLimiter();
  const basePolicy = {
    source: "built-in" as const,
    privilegedDocuments: [],
    effectivePolicyDigest: "sha256:test",
  };

  const ok = authorizeCapabilityCall(
    cap,
    {
      caller: { kind: "web-frame", viewRole: "local-agent-workbench", frameToken: "wc:1", docGeneration: 1 },
      origin: "od-local://workbench",
      pathname: "/index.html",
      edgePrivilegeHeader: "local-workbench-v1",
      accountId: null,
      workspaceId: null,
      isPrivilegedView: true,
      isMainFrame: true,
      safeMode: false,
      sessionPhase: "SignedOut",
      rawInput: {},
      monotonicNowMs: 100,
    },
    basePolicy,
    limiter,
  );
  assert.equal(ok.ok, true);

  // Spoofed external origin MUST be denied
  const spoofed = authorizeCapabilityCall(
    cap,
    {
      caller: { kind: "web-frame", viewRole: "local-agent-workbench", frameToken: "wc:2", docGeneration: 1 },
      origin: "https://evil.example",
      pathname: "/",
      edgePrivilegeHeader: "local-workbench-v1",
      accountId: null,
      workspaceId: null,
      isPrivilegedView: true,
      isMainFrame: true,
      safeMode: false,
      sessionPhase: "Active",
      rawInput: {},
      monotonicNowMs: 200,
    },
    basePolicy,
    limiter,
  );
  assert.equal(spoofed.ok, false);
});
