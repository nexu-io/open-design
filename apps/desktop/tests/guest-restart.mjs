// Run with Node inside Xvfb after building. Both launches use the same fresh profile.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";

const root = mkdtempSync(join(tmpdir(), "guest-restart-"));
function run(mode) {
  return spawnSync(electron, [
    ...process.argv.slice(2), fileURLToPath(new URL("./account-transition-smoke.mjs", import.meta.url)), mode,
  ], { env: { ...process.env, OD_SMOKE_ROOT: root }, timeout: 30000, encoding: "utf8" });
}
const killed = run("kill-before-commit");
assert.equal(killed.signal, "SIGKILL", killed.stderr);
const restored = run("restart-guest");
assert.equal(restored.status, 0, restored.stderr);
assert.match(restored.stdout, /PASS transition restart-guest/);
console.log("PASS guest draft remains unclaimed after SIGKILL before cookie commit");
