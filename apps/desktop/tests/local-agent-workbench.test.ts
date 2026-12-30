import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentExecutionMode } from "@open-design/bridge-contract";
import {
  LocalAgentRuntime,
  LocalAgentSecretVault,
  type Electron46AsyncSafeStorage,
} from "@open-design/desktop-adapters";
import { CapabilityIpcTransport } from "../dist/ipc-transport.js";
import { registerLocalAgentCapabilities } from "../dist/local-agent-capabilities.js";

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
