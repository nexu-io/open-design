// The package smoke supplies the checksum-verified, unmodified Electron executable.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const electron = process.argv[2];
const scratch = mkdtempSync(join(tmpdir(), "account-restart-"));
function run(root, mode) {
  const env = { OD_SMOKE_ROOT: root };
  for (const key of ["PATH", "SystemRoot", "HOME", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP",
    "TMPDIR", "DISPLAY", "XAUTHORITY", "LD_LIBRARY_PATH", "LANG"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const result = spawnSync(electron, [
    ...process.argv.slice(3), fileURLToPath(new URL("./account-switch-smoke.mjs", import.meta.url)), mode,
  ], { env, timeout: 30000, encoding: "utf8" });
  if (result.error) throw result.error;
  if (mode === "kill-before-commit") {
    assert.equal(readFileSync(join(root, "before-commit"), "utf8"), "guest");
    if (process.platform === "win32") assert.notEqual(result.status, 0);
    else assert.equal(result.signal, "SIGKILL");
  } else {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.match(/^PASS .+/gm)?.length, mode === "reauth" ? 2 : 1);
    console.log(result.stdout.trim());
  }
}
try {
  for (const mode of ["reauth", "cold-active", "cold-guest", "cold-switch", "cold-safe", "owner-quit"]) {
    run(mkdtempSync(join(scratch, mode + "-")), mode);
  }
  const guest = mkdtempSync(join(scratch, "guest-"));
  run(guest, "kill-before-commit");
  run(guest, "restart-guest");
  run(mkdtempSync(join(scratch, "safe-")), "safe-switch");
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
