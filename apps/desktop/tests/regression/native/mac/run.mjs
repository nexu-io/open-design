import { emitResult } from "../../ci/receipts.mjs";
import { coldStarts, verdict } from "./explore.mjs";
import { groups, assertions, before, expected, manual } from "./expected.mjs";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import assert from "node:assert/strict";

const {
  values: { out, commit, shard = "1/1" },
} = parseArgs({
  options: {
    out: { type: "string" },
    commit: { type: "string" },
    shard: { type: "string" },
  },
});
assert.match(commit, /^[0-9a-f]{40}$/);
assert.match(shard, /^[1-9]\d*\/[1-9]\d*$/);
const [index, count] = shard.split("/").map(Number);
assert(index <= count);
assert(
  process.platform === "darwin" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
    process.env.GITHUB_ACTIONS === "true",
);
const platform = "darwin-" + process.arch;
const controlCommit = process.env.OD_BEFORE_OUT
  ? execFileSync("git", ["-C", resolve(process.env.OD_BEFORE_OUT), "rev-parse", "HEAD"], {
      encoding: "utf8",
      timeout: 5000,
    }).trim()
  : before;
// Keep related checks in the same Electron process, including close/reopen.
const phases = Object.entries(groups).filter((_, i) => i % count === index - 1);
const keysForShard = new Set(phases.flatMap(([, keys]) => keys));
if (index === 1) for (const key of ["install", ...Object.keys(manual)]) keysForShard.add(key);
const plan = expected(platform).filter(item => keysForShard.has(item.id.split(".")[1]));
assert(plan.length, "Empty native Mac shard");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "expected.json"), JSON.stringify(plan, null, 2) + "\n");
const log = join(out, "results.jsonl");
appendFileSync(log, "");

const attempt =
  1 +
  Math.max(
    0,
    ...readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((r) => r.platform === platform)
      .map((r) => r.attempt),
  );
const prefix = platform + "-" + attempt;
const shots = resolve(out, prefix);
mkdirSync(shots);
const root = mkdtempSync(join(tmpdir(), "od-native-"));
const home = join(root, "home");
mkdirSync(home);
const env = { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: root, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
const completed = new Set();
function record(name, status, reason, ms = 0, detail = "", simulated = false) {
  if (completed.has(name)) return;
  const item = plan.find((p) => p.id.split(".")[1] === name);
  assert(item);
  const shot = existsSync(join(shots, name + ".png")) ? prefix + "/" + name + ".png" : null;
  if (status === "pass" && !shot) {
    status = "blocked";
    reason = "No screenshot available";
  }
  completed.add(name);
  const row = {
    ...item,
    v: 1,
    commit,
    attempt,
    ms,
    status,
    reason,
    evidence: simulated ? "simulated" : "packaged",
    axes: {
      backend: name === "exploreAX" ? "guest-explore-read-only" : "offline-fixture",
      ...(name === "exploreAX" ? { control: controlCommit } : {}),
      host: name === "install" ? "internal" : "stock-electron",
      source: name.startsWith("before") ? controlCommit : commit,
    },
    steps: [
      {
        name: (simulated ? "simulated " : "native ") + name + " " + detail,
        status,
        shot,
        assertion: ["pass", "fail"].includes(status)
          ? name === "exploreAX"
            ? assertions[name]
            : detail || assertions[name]
          : undefined,
      },
    ],
  };
  emitResult(log, row);
  console.log(name, status, reason ?? "", detail);
  if (status === "fail" || status === "invalid") process.exitCode = 1;
}
const options = { cwd: root, env, timeout: 90000, killSignal: "SIGKILL", stdio: "pipe" };
const run = (tool, ...args) => execFileSync(tool, args, options);
function install(path, name) {
  const app = join(root, name, "OpenDesign.app");
  run("ditto", resolve(path, "installer/payload/OpenDesign.app"), app);
  run("codesign", "--verify", "--deep", "--strict", app);
  assert.equal(
    run("plutil", "-extract", "CFBundleIdentifier", "raw", "-o", "-", join(app, "Contents/Info.plist"))
      .toString()
      .trim(),
    "io.open-design.desktop.next.test",
  );
  return join(app, "Contents");
}
function exploreAX(baseline, dist) {
  const start = Date.now();
  const os = run("sw_vers", "-productVersion").toString().trim();
  if (!baseline || controlCommit !== before) {
    record("exploreAX", "blocked", "Pinned beta.3 build unavailable on macOS " + os);
    return;
  }
  const trials = { control: [], candidate: [] };
  outer: for (const role of ["control", "candidate"]) {
    for (let i = 0; i < coldStarts[role]; i++) {
      const profile = join(root, "explore-" + role + i);
      mkdirSync(profile);
      const journal = join(profile, "outcome");
      const child = spawnSync(
        join(root, "runtime/Electron.app/Contents/MacOS/Electron"),
        [join(import.meta.dirname, "explore-host.mjs"), "--user-data-dir=" + profile, "--use-mock-keychain"],
        {
          ...options,
          stdio: "ignore",
          timeout: 35000,
          env: {
            ...env,
            OD_HOSTED: process.env.RUNNER_ENVIRONMENT,
            OD_ROLE: role,
            OD_DIST: role === "control" ? baseline : dist,
            OD_JOURNAL: journal,
            OD_SHOT: role === "candidate" && i === 0 ? join(shots, "exploreAX.png") : "",
          },
        },
      );
      const stage = existsSync(journal) ? readFileSync(journal, "utf8") : "host unavailable";
      const outcome = !child.error && !child.signal && child.status === 0 ? stage : "host stopped during " + stage;
      trials[role].push(outcome);
      if (!["ok", "crashed"].includes(outcome)) break outer;
    }
  }
  const result = verdict(os, trials);
  writeFileSync(
    join(shots, "exploreAX.json"),
    JSON.stringify({ os, controlCommit, commit, trials, result }, null, 2) + "\n",
  );
  record("exploreAX", result.status, result.reason, Date.now() - start, result.detail);
}
function phase(name, dist) {
  const journal = join(root, name + ".jsonl");
  const profile = join(root, name);
  mkdirSync(profile);
  const start = Date.now();
  const child = spawnSync(
    join(root, "runtime/Electron.app/Contents/MacOS/Electron"),
    [join(import.meta.dirname, "host.mjs"), "--user-data-dir=" + profile],
    {
      ...options,
      timeout: /^(before|after)\d$/.test(name) ? 50000 : ["controls", "dialogs", "notification"].includes(name) ? 38000 : 23500,
      stdio: "ignore",
      env: { ...env, OD_DIST: dist, OD_SHOTS: shots, OD_PHASE: name, OD_JOURNAL: journal },
    },
  );
  let active,
    stage = "process launch";
  if (existsSync(journal))
    for (const line of readFileSync(journal, "utf8").trim().split("\n").filter(Boolean)) {
      const row = JSON.parse(line);
      if (row.stage) {
        stage = row.stage;
        continue;
      }
      if (row.debug) {
        console.log("host", row.debug, row.kind);
        continue;
      }
      if (row.start) {
        active = row.name;
        stage = active;
      } else {
        record(row.name, row.status, row.reason, row.ms, row.detail, row.simulated);
        active = undefined;
      }
    }
  console.log("phase", name, child.status, child.signal, Date.now() - start, stage);
  if (active) {
    const clean = !child.error && !child.signal && child.status === 0;
    const success = clean && active === "quit" && stage === "PASS quit";
    record(
      active,
      success ? "pass" : "fail",
      success
        ? undefined
        : clean
          ? "Last window closed and process exited at " + stage
          : "Host exited or timed out during " + stage,
      Date.now() - start,
    );
  } else if (child.error || child.signal || child.status !== 0) process.exitCode = 1;
  for (const key of groups[name])
    if (!completed.has(key)) {
      const exited = key === "reopen" && active === "close" && child.status === 0;
      record(
        key,
        exited ? "blocked" : "fail",
        exited
          ? "Application exited with status 0 after last window closed, no live Dock tile"
          : "Probe group stopped at " + stage + " (" + (child.signal || child.status || "incomplete") + ")",
      );
    }
}
try {
  const current = process.env.OD_INTERNAL_OUT;
  const contents = install(current, "candidate");
  const start = Date.now();
  run(join(contents, "MacOS/OpenDesign"), "--internal-install-smoke");
  assert(readFileSync(join(root, "installed.png")).length > 1024);
  copyFileSync(join(root, "installed.png"), join(shots, "install.png"));
  if (index === 1) record("install", "pass", undefined, Date.now() - start, "isolated guest launch");
  run("ditto", "-x", "-k", resolve(current, "runtime/electron.zip"), join(root, "runtime"));
  execFileSync(
    "xcrun",
    ["swiftc", join(import.meta.dirname, "Observer.swift"), "-o", join(root, "observer")],
    {
      timeout: 120000,
      stdio: "inherit",
    },
  );
  const dist = join(contents, "Resources/app/dist");
  const baseline = process.env.OD_BEFORE_OUT
    ? join(install(process.env.OD_BEFORE_OUT, "baseline"), "Resources/app/dist")
    : null;
  for (const [name, keys] of phases) {
    const source = name.startsWith("before") ? baseline : dist;
    if (!source) continue;
    try {
      if (name === "exploreAX") exploreAX(baseline, dist);
      else phase(name, source);
    } catch {
      for (const key of keys) record(key, "fail", "Group " + name + " failed to collect its journal");
    }
  }
} catch (error) {
  console.log("Setup failed", error.code ?? error.status ?? "assertion");
  if (index === 1 && !completed.has("install")) record("install", "fail", "Internal bundle verification or launch failed");
  process.exitCode = 1;
} finally {
  for (const item of plan) {
    const name = item.id.split(".")[1];
    const reason =
      manual[name]?.[1] ??
      (name === "reopen" && completed.has("close") ? "No resident app for Dock activation" : undefined);
    record(
      name,
      reason ? "blocked" : "not-run",
      reason ?? "Probe did not execute. Check setup and phase exit.",
    );
  }
  rmSync(root, { recursive: true, force: true });
}
