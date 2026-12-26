import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyReceipts } from "../ci/receipts.mjs";

const [old, next, dest] = process.argv.slice(2);
if (process.platform !== "darwin" || process.arch !== "x64") throw Error("Requires Intel Mac");
for (let round = 1; round <= 10; round++) {
  for (const [mode, shard] of [["portal", 55], ["auth", 54], ["pac", 53]]) {
    for (const commit of [old, next]) {
      const out = resolve(dest, commit, mode, String(round));
      mkdirSync(out, { recursive: true });
      const child = spawnSync(process.execPath, ["apps/desktop/tests/regression/env/run.mjs", "--commit", commit,
        "--out", out, "--shard", shard + "/55"], {
        cwd: join(process.env.RUNNER_TEMP, commit), timeout: 45000, stdio: "ignore",
        env: { ...process.env, OD_PROXY_ROUTE_PROBE: process.env.OD_PROXY_ROUTE_PROBE ?? "0",
          OD_PROXY_TRACE: join(out, "trace.jsonl"), OD_PROXY_RECOVERY: "1" },
      });
      try {
        const row = JSON.parse(readFileSync(join(out, "results.jsonl"), "utf8"));
        verifyReceipts(out, [row]);
        if (row.id !== "env:network-" + mode + "@darwin-x64" || row.commit !== commit ||
            row.status !== "pass" || child.error || child.signal || child.status !== 0) throw Error("Outcome failed");
        console.log(commit.slice(0, 8), mode, round, "pass");
      } catch {
        process.exitCode = 1;
        console.log(commit.slice(0, 8), mode, round, "fail", child.status, child.signal, child.error?.code);
      }
    }
  }
}
