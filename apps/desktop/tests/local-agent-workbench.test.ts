import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentExecutionMode } from "@open-design/bridge-contract";
import {
  LocalAgentRuntime,
  LocalAgentSecretVault,
  type Electron46AsyncSafeStorage,
} from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { CapabilityIpcTransport } from "../dist/ipc-transport.js";
import { registerLocalAgentCapabilities } from "../dist/local-agent-capabilities.js";
import { createLoopbackLocalAgentServer, isAllowedStudioOrigin } from "../dist/local-agent-loopback.js";

function createTestSafeStorage(): Electron46AsyncSafeStorage {
  const key = randomBytes(32);
  return {
    async isAsyncEncryptionAvailable(): Promise<boolean> {
      return true;
    },
    async encryptStringAsync(plainText: string): Promise<Buffer> {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]);
    },
    async decryptStringAsync(encrypted: Buffer) {
      const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(0, 12));
      decipher.setAuthTag(encrypted.subarray(12, 28));
      const result = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString("utf8");
      return { shouldReEncrypt: false, result };
    },
  };
}

test("registerLocalAgentCapabilities enforces workbench origin and executes full IPC workflow", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-desktop-la-"));
  let mode: AgentExecutionMode = "local";
  let openedPreview: string | null = null;

  const runtime = new LocalAgentRuntime({
    dataRoot: root,
    secretVault: new LocalAgentSecretVault(createTestSafeStorage()),
    openExternalUrl: () => undefined,
    getMode: () => mode,
    setMode: (next) => {
      mode = next;
    },
    getAccountContext: () => ({ accountKey: "acct_desktop", accountId: "user_desktop" }),
    legacyCandidateDirs: [],
  });

  const transport = new CapabilityIpcTransport();
  registerLocalAgentCapabilities(transport, runtime, {
    requestModeSwitch: async (next) => {
      mode = next;
      return mode;
    },
    openStudioPreview: async (url) => {
      openedPreview = url;
      return { opened: true, url };
    },
    closeStudioPreview: async () => {
      openedPreview = null;
      return { closed: true };
    },
    openExternalUrl: async () => ({ opened: true }),
  });

  const policy = {
    source: "built-in" as const,
    privilegedDocuments: [],
    effectivePolicyDigest: "sha256:test",
  };
  let tick = 1000;
  const workbenchEnvelope = (rawInput: unknown) => ({
    caller: { kind: "web-frame" as const, viewRole: "local-agent-workbench" as const, frameToken: "wc:99", docGeneration: 1 },
    origin: "od-local://workbench",
    pathname: "/index.html",
    edgePrivilegeHeader: "local-workbench-v1",
    accountId: "user_desktop",
    workspaceId: null,
    isPrivilegedView: true,
    isMainFrame: true,
    safeMode: false,
    sessionPhase: "Active" as const,
    rawInput,
    monotonicNowMs: (tick += 20),
  });

  try {
    // 1. Bootstrap succeeds for od-local://workbench
    const bootRes = await transport.dispatch("localAgent.bootstrap", workbenchEnvelope({}), policy);
    assert.equal(bootRes.ok, true);
    if (bootRes.ok) {
      const snap = bootRes.data as { mode: string; mediaProviders: unknown[] };
      assert.equal(snap.mode, "local");
      assert.equal(snap.mediaProviders.length, 14);
    }

    // 2. Spoofed studio-main caller is FORBIDDEN
    const denied = await transport.dispatch(
      "localAgent.bootstrap",
      {
        ...workbenchEnvelope({}),
        caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "wc:1", docGeneration: 1 },
        origin: "https://apps.open-design.ai",
        edgePrivilegeHeader: "studio-v1",
      },
      policy,
    );
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.error.code, "FORBIDDEN");

    // 3. Create session, save BYOK keys, open preview, switch mode back to cloud
    const sessRes = await transport.dispatch(
      "localAgent.sessions.create",
      workbenchEnvelope({ title: "Test Workbench Session", providerId: "pi-byok", model: "openai:gpt-5" }),
      policy,
    );
    assert.equal(sessRes.ok, true);

    const previewRes = await transport.dispatch(
      "localAgent.preview.open",
      workbenchEnvelope({ url: "https://apps.open-design.ai/game/demo" }),
      policy,
    );
    assert.equal(previewRes.ok, true);
    assert.equal(openedPreview, "https://apps.open-design.ai/game/demo");

    const modeRes = await transport.dispatch(
      "localAgent.setMode",
      workbenchEnvelope({ mode: "cloud" }),
      policy,
    );
    assert.equal(modeRes.ok, true);
    assert.equal(mode, "cloud");
  } finally {
    await runtime.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

function loopbackRequest(options: {
  readonly port: number;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}): Promise<{ readonly status: number; readonly text: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolveReq({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", rejectReq);
    if (options.body) req.write(options.body);
    req.end();
  });
}

test("loopback local agent daemon enforces Host/Origin, single-use nonce handshake, and RPC auth", async () => {
  assert.equal(isAllowedStudioOrigin("https://open-design.ai", false), true);
  assert.equal(isAllowedStudioOrigin("https://apps.open-design.ai", false), true);
  assert.equal(isAllowedStudioOrigin("https://evil.example", false), false);
  assert.equal(isAllowedStudioOrigin("http://127.0.0.1:5173", false), false);
  assert.equal(isAllowedStudioOrigin("http://127.0.0.1:5173", true), true);

  const root = mkdtempSync(join(tmpdir(), "od-desktop-daemon-"));
  const shellRuntime = bootstrapDesktopShell(root);
  let mode: AgentExecutionMode = "cloud";
  const runtime = new LocalAgentRuntime({
    dataRoot: root,
    secretVault: new LocalAgentSecretVault(createTestSafeStorage()),
    openExternalUrl: () => undefined,
    getMode: () => mode,
    setMode: (next) => {
      mode = next;
    },
    getAccountContext: () => ({ accountKey: "acct_daemon", accountId: "user_daemon" }),
    legacyCandidateDirs: [],
  });
  registerLocalAgentCapabilities(shellRuntime.transport, runtime, {
    requestModeSwitch: async (next) => {
      mode = next;
      return mode;
    },
    openStudioPreview: async (url) => ({ opened: true, url }),
    closeStudioPreview: async () => ({ closed: true }),
    openExternalUrl: async () => ({ opened: true }),
  });

  const daemon = createLoopbackLocalAgentServer({
    runtime,
    shellRuntime,
    allowLoopbackDevOrigins: false,
  });

  try {
    const port = await daemon.start();
    const origin = "https://open-design.ai";
    const ownSession = runtime.createSession({ providerId: "pi-byok", model: "openai:gpt-5" });
    const otherSession = runtime.createSession({ providerId: "pi-byok", model: "openai:gpt-5" });
    const mediaRoot = runtime.getMediaRootDir();
    mkdirSync(join(mediaRoot, ownSession.sessionId), { recursive: true });
    mkdirSync(join(mediaRoot, otherSession.sessionId), { recursive: true });
    writeFileSync(join(mediaRoot, ownSession.sessionId, "own.png"), "own-media");
    writeFileSync(join(mediaRoot, otherSession.sessionId, "secret.png"), "other-media");

    // 1. DNS-rebinding Host header spoofing is rejected with 403
    const badHost = await loopbackRequest({
      port,
      method: "GET",
      path: "/v1/health",
      headers: { Host: "evil.local:1234", Origin: origin },
    });
    assert.equal(badHost.status, 403);

    // 2. Disallowed origin is rejected with 403
    const badOrigin = await loopbackRequest({
      port,
      method: "GET",
      path: "/v1/health",
      headers: { Origin: "https://attacker.example" },
    });
    assert.equal(badOrigin.status, 403);

    // 3. Unauthenticated RPC is rejected with 401
    const unauthRpc = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/rpc",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ capability: "localAgent.bootstrap", input: {} }),
    });
    assert.equal(unauthRpc.status, 401);

    // 4. Single-use nonce handshake succeeds once and rejects replay
    const minted = daemon.mintNonce(origin);
    assert.ok(minted);
    const hs1 = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/handshake",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ nonce: minted.nonce }),
    });
    assert.equal(hs1.status, 200);
    const hsData = JSON.parse(hs1.text) as { ok: boolean; sessionToken: string };
    assert.equal(hsData.ok, true);
    assert.ok(hsData.sessionToken.length >= 32);

    const hsReplay = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/handshake",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ nonce: minted.nonce }),
    });
    assert.equal(hsReplay.status, 401);

    // 5. Authenticated RPC executes localAgent.bootstrap cleanly
    const rpcRes = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/rpc",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
      body: JSON.stringify({ capability: "localAgent.bootstrap", input: {} }),
    });
    assert.equal(rpcRes.status, 200);
    const rpcJson = JSON.parse(rpcRes.text) as { ok: boolean; data?: { mode: string; mediaProviders: unknown[] } };
    assert.equal(rpcJson.ok, true);
    assert.equal(rpcJson.data?.mode, "cloud");
    assert.equal(rpcJson.data?.mediaProviders.length, 14);

    // 6. Cross-origin session token reuse fails closed
    const wrongOriginToken = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/rpc",
      headers: {
        Origin: "https://apps.open-design.ai",
        "Content-Type": "application/json",
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
      body: JSON.stringify({ capability: "localAgent.bootstrap", input: {} }),
    });
    assert.equal(wrongOriginToken.status, 401);

    // 7. Media path traversal is rejected with 403
    const traversal = await loopbackRequest({
      port,
      method: "GET",
      path: "/v1/media/..%2F..%2Fetc%2Fpasswd",
      headers: {
        Origin: origin,
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
    });
    assert.equal(traversal.status, 403);
    const ownedMedia = await loopbackRequest({
      port,
      method: "GET",
      path: `/v1/media/${ownSession.sessionId}/own.png`,
      headers: {
        Origin: origin,
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
    });
    assert.equal(ownedMedia.status, 200);
    assert.equal(ownedMedia.text, "own-media");
    const crossSessionTraversal = await loopbackRequest({
      port,
      method: "GET",
      path: `/v1/media/${ownSession.sessionId}/..%2F${otherSession.sessionId}/secret.png`,
      headers: {
        Origin: origin,
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
    });
    assert.equal(crossSessionTraversal.status, 403);
    const encodedSessionTraversal = await loopbackRequest({
      port,
      method: "GET",
      path: `/v1/media/${ownSession.sessionId}%2F..%2F${otherSession.sessionId}%2Fsecret.png`,
      headers: {
        Origin: origin,
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
    });
    assert.equal(encodedSessionTraversal.status, 403);

    // 8. Non-localAgent.* capabilities are rejected with 403
    const forbiddenCap = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/rpc",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
      body: JSON.stringify({ capability: "updater.checkForUpdates", input: {} }),
    });
    assert.equal(forbiddenCap.status, 403);

    // 9. Staging origin is permitted in non-production mode and rejected in production mode
    assert.equal(isAllowedStudioOrigin("https://open-design.powerformer.net", true), true);
    assert.equal(isAllowedStudioOrigin("https://open-design.powerformer.net", false), false);

    // 10. Revoking all sessions invalidates previously issued tokens immediately
    daemon.revokeAllSessions();
    const revokedRpc = await loopbackRequest({
      port,
      method: "POST",
      path: "/v1/rpc",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-OD-Local-Agent-Token": hsData.sessionToken,
      },
      body: JSON.stringify({ capability: "localAgent.bootstrap", input: {} }),
    });
    assert.equal(revokedRpc.status, 401);
  } finally {
    await daemon.stop();
    await runtime.dispose();
    shellRuntime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});
