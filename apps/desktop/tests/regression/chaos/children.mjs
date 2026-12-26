import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

// Only use PIDs observed by the owning Electron instance. Never terminate a PID during cleanup.
export function snapshot(app, root) {
  const ids = app.getAppMetrics().map(metric => metric.pid).filter(id => id !== process.pid);
  writeFileSync(join(root, "chaos-children.json"), JSON.stringify(ids));
}
function alive(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  try {
    process.kill(pid, 0);
    // Minimal containers can retain an exited child's process table slot until init collects it.
    if (process.platform === "linux" && /^State:\s+Z/m.test(readFileSync("/proc/" + pid + "/status", "utf8"))) return false;
    return true;
  } catch (error) {
    return !["ESRCH", "ENOENT"].includes(error.code);
  }
}
export async function checkChildren(root) {
  const file = join(root, "chaos-children.json");
  assert.ok(existsSync(file), "no child evidence");
  const ids = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(ids.length > 0);
  const deadline = performance.now() + 5000;
  while (ids.some(alive) && performance.now() < deadline) await delay(50);
  assert.ok(!ids.some(alive), "Electron child still running after exit");
}
