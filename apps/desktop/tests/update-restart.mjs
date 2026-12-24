import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import electron from "electron";

const root = mkdtempSync(join(tmpdir(), "update-restart-"));
for (const mode of ["--upgrade", "--restart"]) {
  const result = spawnSync(electron, [...process.argv.slice(2), join(import.meta.dirname, "update-smoke.mjs"), mode], {
    timeout: 30000, encoding: "utf8", env: { ...process.env, HOME: root, OD_SMOKE_ROOT: root },
  });
  console.log(result.stdout);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, mode === "--upgrade" ? /after stop and disposal/ : /SQLite draft restored/);
}
