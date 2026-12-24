import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  LegacyAdapterError,
  loadLegacyHandoffContract,
  openLegacy027,
  verifyOffline,
  writeOfflinePackageAtomic,
} from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "./main.js";

// Tiny synthetic 0.27.4 app.sqlite fixture (1 project row `p.demo`, zero user data)
// used exclusively by the zero-account demo sandbox to exercise offline legacy export.
export const SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64: string =
  "H4sIAAAAAAACE+1STUoDMRj9Mh3UCl2XIoUPRFAYKuIFrDWU4ljrdAS7CrGJZer82aSgS/EUHsNTeAg3vYIbcWmm7VARxJ0L7eN75H0vISF56Z65gZZ4lYwirnEfLCAEDhABjAQowALE0P7S/wQLao9PJfJuxARgQp7hl3EvyGq5WiUPG5pfhjIdJUPZ1yofrYZH6z5Fv37oUszd7UCgTy987Hitk7rXw2PaczDmkZzZ7VPDc9d1UF0HYcjmyx0UUgWDmKk7pWW0sFMZiyAeMLN/lOq5GUnNBdecDVUSz73+SHItBTNRtNo+bVLv01njVHw3ubNrrZQbVQJBLOStuglNpoyPdTLtWX4vtperLNe17H1KWZDkBUwt8bewSYqVrUzYdloTMkqODLEz+wGy+wqGZH2a/xuYWuLfoFioFGd/4gMrUKjvAAYAAA==";

export interface DemoSandboxReport {
  readonly distributionId: string;
  readonly appId: string;
  readonly policyDigest: string;
  readonly hostInfoDenied: boolean;
  readonly legacyContractVersion: string;
  readonly legacyOfflineExportOk: boolean;
  readonly sqliteJournalMode: string;
}

function runSyntheticLegacyOfflineDemo(tempRoot: string, legacyVersion: string): boolean {
  const canonicalTemp = realpathSync.native(tempRoot);
  const legacyProductRoot = join(canonicalTemp, "legacy-demo", "Open Design");
  const legacyDataDir = join(legacyProductRoot, "namespaces", "release-stable", "data");
  const legacyProjectDir = join(legacyDataDir, "projects", "p.demo");
  mkdirSync(legacyProjectDir, { recursive: true });
  writeFileSync(
    join(legacyDataDir, "app.sqlite"),
    gunzipSync(Buffer.from(SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64, "base64")),
  );
  writeFileSync(join(legacyProjectDir, "canvas.txt"), "synthetic-demo-canvas", "utf8");

  try {
    const view = openLegacy027(legacyProductRoot, "release-stable", legacyVersion);
    const pkg = view.exportProject("p.demo");
    const exportFile = join(canonicalTemp, "legacy-demo-export.json");
    writeOfflinePackageAtomic(exportFile, pkg);
    return view.projects.length === 1 && verifyOffline(readFileSync(exportFile), pkg.sha256);
  } catch (err) {
    if (err instanceof LegacyAdapterError) {
      throw new Error(`Demo legacy offline export failed (${err.code}): ${err.message}`);
    }
    throw err;
  }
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
        sessionPhase: runtime.getState().session.phase,
        safeMode: runtime.getState().boot.safeModeActive,
        isPrivilegedView: false,
        isMainFrame: true,
        rawInput: {},
        monotonicNowMs: Math.round(performance.now()),
      },
      runtime.policy,
    );

    const handoffPath = fileURLToPath(
      new URL("../../../contracts/legacy-handoff-v1.json", import.meta.url),
    );
    const handoff = loadLegacyHandoffContract(handoffPath);
    const legacyOfflineExportOk = runSyntheticLegacyOfflineDemo(tempRoot, handoff.legacyVersion);

    return {
      distributionId: runtime.manifest.distributionId,
      appId: runtime.manifest.appId,
      policyDigest: runtime.policy.effectivePolicyDigest,
      hostInfoDenied: !response.ok && response.error.code === "FORBIDDEN",
      legacyContractVersion: handoff.legacyVersion,
      legacyOfflineExportOk,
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
