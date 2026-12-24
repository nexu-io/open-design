import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadLegacyHandoffContract } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "./main.js";

export interface DemoSandboxReport {
  readonly distributionId: string;
  readonly appId: string;
  readonly policyDigest: string;
  readonly hostInfoOk: boolean;
  readonly legacyContractVersion: string;
  readonly sqliteJournalMode: string;
}

export async function runDemoSandbox(): Promise<DemoSandboxReport> {
  const tempRoot = mkdtempSync(join(tmpdir(), "od-next-demo-"));
  const runtime = bootstrapDesktopShell(tempRoot);
  try {
    const response = await runtime.transport.dispatch(
      "host.info",
      {
        caller: {
          kind: "web-frame",
          viewRole: "studio-main",
          frameToken: "demo_frame_1",
          docGeneration: 1,
        },
        origin: "https://apps.open-design.ai",
        pathname: "/",
        edgePrivilegeHeader: "studio-v1",
        accountId: null,
        workspaceId: null,
        isDrainingAccount: false,
        rawInput: {},
        monotonicNowMs: Math.round(performance.now()),
      },
      {
        privilegedDocuments: runtime.policy.privilegedDocuments,
        effectivePolicyDigest: runtime.policy.effectivePolicyDigest,
      },
    );

    const handoffPath = fileURLToPath(
      new URL("../../../contracts/legacy-handoff-v1.json", import.meta.url),
    );
    const handoff = loadLegacyHandoffContract(handoffPath);

    return {
      distributionId: runtime.manifest.distributionId,
      appId: runtime.manifest.appId,
      policyDigest: runtime.policy.effectivePolicyDigest,
      hostInfoOk: response.ok,
      legacyContractVersion: handoff.legacyVersion,
      sqliteJournalMode: runtime.shellStore.openReport.journalMode,
    };
  } finally {
    runtime.shutdown("user-quit");
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.env["OD_DEMO_MODE"] === "1") {
  const report = await runDemoSandbox();
  process.stdout.write(`${JSON.stringify({ ok: true, mode: "zero-account-demo", ...report }, null, 2)}\n`);
}
