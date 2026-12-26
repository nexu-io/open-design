import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

export function native(key, root) {
  if (process.platform === "win32") {
    // Substitute only known-folder results. Evaluate the real path selection
    // before COM, registry writes, file deployment or any setup invocation.
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File",
      join(import.meta.dirname, "registration.ps1"), key, root], { timeout: 12000, stdio: "pipe" });
    assert.equal(result.status, 0);
    return;
  }
  assert.equal(process.platform, "darwin");
  const source = readFileSync("packages/desktop-adapters/src/updater/mac.ts", "utf8");
  const exchange = /const exchange = `([^`]+)`/.exec(source)?.[1];
  assert.ok(exchange);
  const a = join(root, "旧 e\u0301 📂.app"), b = join(root, "新 [2] %.app");
  for (const [dir, content] of [[a,"previous"],[b,"next"]]) {
    mkdirSync(dir); writeFileSync(join(dir, "payload"), content);
  }
  const expired = key === "expired-exchange";
  const result = spawnSync("/usr/bin/osascript", ["-l","JavaScript","-e",exchange,a,b,
    String(Date.now() + (expired ? -1 : 60000))], { timeout: 10000, encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim() === "expired", expired);
  assert.deepEqual([a,b].map(dir => readFileSync(join(dir, "payload"), "utf8")),
    expired ? ["previous","next"] : ["next","previous"]);
}
