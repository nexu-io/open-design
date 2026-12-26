import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { installer } from "./package.mjs";

// Keep the two package consumers and all edge shards that touch the default
// bundle serialized. No more than three suite processes share the desktop.
export function lanes(jobs) {
  const groups = [
    ["smoke", "input", "audit", "chaos"],
    ["risk", "env", "upgrade", "pairs"],
    ["edge-files", "journey", "native", "edge-mac"],
  ];
  const queues = groups.map(group => group.flatMap(name => jobs.filter(j => j.suite === name)));
  if (queues.flat().length !== jobs.length) throw Error("Unscheduled Mac suite");
  return queues;
}

async function main() {
  const { HOST_LABEL, BATCH_START, GITHUB_SHA, VERIFIED } = process.env;
  const quick = process.env.GITHUB_EVENT_NAME === "pull_request";
  const deadline = (Number(BATCH_START) + (quick ? 10 : 205) * 60) * 1000;
  if (!Number.isFinite(deadline) || process.platform !== "darwin") throw Error("Expected timed Mac allocation");
  const jobs = JSON.parse(readFileSync("regression-history/jobs.json", "utf8"))
    .filter(j => j.os === HOST_LABEL && !(j.suite === "journey" && VERIFIED));
  if (!jobs.length) throw Error("Missing Mac plan");
  mkdirSync("evidence", { recursive: true });
  const platform = process.platform + "-" + process.arch;
  try {
    await installer(platform, false, true);
  } catch {
    console.error("Internal Mac installer unavailable");
    process.exitCode = 1;
  }
  const run = job => new Promise(resolveJob => {
    const out = join("evidence", job.artifact);
    mkdirSync(out, { recursive: true });
    const fail = reason => {
      process.exitCode = 1;
      writeFileSync(join(out, "runner-failed"), reason);
      console.error(job.artifact, reason);
    };
    const remaining = deadline - Date.now();
    if (remaining < 1000) {
      fail("Mac allocation ended before launch");
      return resolveJob();
    }
    const child = spawn(process.execPath, ["scripts/regression/run.mjs", job.suite, out, job.shard, GITHUB_SHA], {
      stdio: "inherit", detached: true,
      env: { ...process.env, HISTORY: resolve("regression-history", job.key), OD_MAC_BATCH: "1" },
    });
    const timer = setTimeout(() => {
      fail("Mac allocation deadline reached");
      if (child.pid) {
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* exited */ }
      }
    }, remaining);
    child.once("error", () => fail("Mac suite failed to launch"));
    child.once("close", code => {
      clearTimeout(timer);
      if (code !== 0 && !existsSync(join(out, "runner-failed"))) fail("Mac suite exited unsuccessfully");
      resolveJob();
    });
  });
  await Promise.all(lanes(jobs).map(async queue => {
    for (const job of queue) await run(job);
  }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
