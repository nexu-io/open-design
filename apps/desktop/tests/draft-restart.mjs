// Run with Node inside Xvfb after building. Both launches use the same fresh profile.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";

const inherited = { ...process.env };
const root = inherited.OD_SMOKE_ROOT ?? mkdtempSync(join(tmpdir(), "draft-restart-"));
function run(mode) {
  return spawnSync(electron, [
    ...process.argv.slice(2), fileURLToPath(new URL("./electron-smoke.mjs", import.meta.url)), mode,
  ], { env: { ...inherited, OD_SMOKE_ROOT: root }, timeout: 30000, encoding: "utf8" });
}
const killed = run("--crash-draft");
assert.equal(killed.signal, "SIGKILL", killed.stderr);
const restored = run("--restart");
assert.equal(restored.status, 0, restored.stderr);
assert.match(restored.stdout, /PASS draft restored/);
console.log("PASS strict draft commit survives immediate SIGKILL and restart");
