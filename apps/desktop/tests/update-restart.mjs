import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import electron from "electron";
import { failThreeStarts } from "./update-failed-starts.mjs";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "update-restart-")));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
function launch(mode) {
  const floor = mode.startsWith("--floor-");
  const profile = floor ? join(root, mode.slice(2).replace(/-resume$/, "")) : root;
  return spawnSync(electron, [...process.argv.slice(2), "--user-data-dir=" + profile, join(import.meta.dirname, floor ? "startup-update-smoke.mjs" : "update-smoke.mjs"), mode], {
    timeout: 30000, encoding: "utf8", env: { ...process.env, HOME: profile, XDG_CONFIG_HOME: profile, OD_SMOKE_ROOT: profile },
  });
}
for (const mode of ["--floor-win", "--floor-win-resume", "--floor-win", "--floor-win-resume",
  "--floor-mac-before", "--floor-mac-before-resume", "--floor-mac-swap", "--floor-mac-swap-resume",
  "--floor-prepare", "--floor-storage", "--floor-open", "--floor-fail", "--floor-revoke", "--floor-clear", "--floor-quit", "--floor-install", "--floor-install-resume",
  "--proxy", "--cross-origin", "--frame-empty", "--frame-dirty", "--frame-nested",
  "--frame-slow", "--frame-rich", "--frame-inactive",
  "--frame-controlled", "--frame-cleared", "--frame-prefilled", "--frame-late", "--frame-multiple", "--frame-stall",
  "--timeout", "--interleaved", "--prepare", "--install-error", "--upgrade", "--restart", "--safe-mode"]) {
  if (mode === "--safe-mode") {
    failThreeStarts(join(root, "unified-v1"), "1.0.0-beta.10", () => launch("--fail-before-window"));
  }
  const result = launch(mode);
  console.log(result.stdout);
  assert.equal(result.status, 0, result.stderr);
  const expected = { "--upgrade": "after stop and disposal", "--restart": "SQLite draft restored" };
  assert.ok(result.stdout.includes(expected[mode] ?? "PASS " + mode));
}
