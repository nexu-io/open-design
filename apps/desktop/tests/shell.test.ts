import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadDistributionManifest } from "../dist/main.js";
import { runDemoSandbox } from "../dist/demo.js";

describe("@open-design/desktop-shell", () => {
  it("validates distributions/opendesign.json and enforces apps/desktop/src/main.ts < 80 lines", () => {
    const manifest = loadDistributionManifest();
    assert.equal(manifest.appId, "io.open-design.desktop");
    assert.equal(manifest.minReleaseVersion, "1.0.0");

    const mainSourcePath = fileURLToPath(new URL("../src/main.ts", import.meta.url));
    const lineCount = readFileSync(mainSourcePath, "utf8").trimEnd().split("\n").length;
    assert.ok(lineCount < 80, `Expected apps/desktop/src/main.ts < 80 lines, got ${String(lineCount)}`);
  });

  it("boots zero-account local demo sandbox cleanly end-to-end", async () => {
    const report = await runDemoSandbox();
    assert.equal(report.distributionId, "opendesign-unified");
    assert.equal(report.hostInfoDenied, true);
    assert.equal(report.legacyContractVersion, "0.27.4");
    assert.equal(report.legacyOfflineExportOk, true);
    assert.equal(report.sqliteJournalMode, "wal");
  });
});

it("keeps unsupported native actions out of the menu", () => {
  const source = readFileSync(new URL("../src/menu.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /checkLocalUpdate|exportDiagnosticBundle|od-update-fixture/);
});

it("never stages updates in the browser profile", () => {
  const source = readFileSync(new URL("../src/menu.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /stagingDir: app.getPath\("userData"\)/);
});
