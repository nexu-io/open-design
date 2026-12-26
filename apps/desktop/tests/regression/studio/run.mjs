// Run only on an isolated internal runner. The gateway is a separate local process.
import { spawnSync, execFileSync } from "node:child_process";
import { join, relative, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import fs from "node:fs";
import assert from "node:assert/strict";
import { JOB_REPORT_DOCUMENTS } from "@open-design/bridge-contract";
import { studio } from "../../../dist/project-route.js";
import { matrix } from "./matrix.mjs";
import { evidence } from "./evidence.mjs";
const { OUTPUT, STUDIO_SOURCE, WEB_SHA, PORT, ELECTRON_BIN } = process.env;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
assert(!process.env.GITHUB_ACTIONS && process.env.STUDIO_INTERNAL === "1");
const attempt = Number(process.env.STUDIO_ATTEMPT ?? 1);
assert(Number.isSafeInteger(attempt) && attempt > 0);
const root = git(process.cwd(), "rev-parse", "--show-toplevel");
assert(/^[a-f0-9]{40}$/.test(WEB_SHA) && WEB_SHA === git(STUDIO_SOURCE, "rev-parse", "HEAD"));
assert(fs.existsSync(join(STUDIO_SOURCE, "studio/build/index.html")));
assert(!git(STUDIO_SOURCE, "status", "--porcelain", "--untracked-files=no"));
assert(isAbsolute(OUTPUT) && Number(PORT) > 1024 && Number(PORT) < 65534);
const rel = relative(root, fs.realpathSync(OUTPUT));
assert(/^\.\.[/\\]/.test(rel) || isAbsolute(rel));
const exe = ELECTRON_BIN ?? (await import("electron")).default;
const CLIENT_SHA = git(root, "rev-parse", "HEAD");
const platform = process.platform + "-" + process.arch;
const routes = JOB_REPORT_DOCUMENTS.filter((u) => u.startsWith(studio)).map((u) =>
  u.slice(studio.length).replace("/", "-"),
);
assert.equal(routes.length, 18);
const flows = {
  login: ["open", "reauth"],
  project: ["home", "draft", "new", "second"],
  generate: ["image", "video", "totals", ...routes],
  download: ["gallery", "copy", "save", "download"],
  native: ["pricing"],
  recover: ["offline"],
  account: ["switch", "workspace"],
  update: ["prepare", "updated"],
  quit: ["reopened"],
};
for (const SHARD of process.argv.slice(2).length ? process.argv.slice(2) : ["0", "1", "2", "3"]) {
  assert(/^[0-3]$/.test(SHARD));
  const LOCALE = Number(SHARD) < 2 ? "en" : "zh-CN",
    THEME = Number(SHARD) % 2 ? "light" : "dark";
  const prefix = LOCALE + "-" + THEME,
    output = join(OUTPUT, prefix);
  fs.mkdirSync(output);
  const PROFILE = fs.mkdtempSync(join(tmpdir(), "studio-regression-"));
  const plan = Object.entries(flows).flatMap(([flow, keys]) => keys.map((key) => ({ flow, key })));
  matrix.forEach((axes, i) => {
    if (i % 4 === Number(SHARD)) plan.push({ flow: "project", key: "pair-" + i, axes });
  });
  for (const entry of plan) entry.id = "studio." + platform + "." + prefix + "." + entry.key;
  fs.writeFileSync(join(output, "expected.json"), JSON.stringify(plan.map((x) => x.id)));
  let error = false;
  const receipts = [];
  try {
    for (const PHASE of ["", "updated", "reopened"]) {
      const result = spawnSync(
        exe,
        [
          ...(process.platform === "linux" ? ["--no-sandbox", "--disable-gpu"] : []),
          "--user-data-dir=" + PROFILE,
          join(import.meta.dirname, "studio.mjs"),
        ],
        {
          cwd: root,
          env: {
            ...process.env,
            CLIENT_SHA,
            PROFILE,
            LOCALE,
            THEME,
            SHARD,
            OUTPUT: output,
            PHASE,
            HOME: PROFILE,
            XDG_CONFIG_HOME: PROFILE,
          },
          stdio: ["ignore", "pipe", "ignore"], encoding: "utf8",
          timeout: PHASE ? 60000 : 420000,
          killSignal: "SIGKILL",
        },
      );
      if (result.status !== 0 || result.error || result.signal) error = true;
      for (const line of (result.stdout || "").split(/\r?\n/)) if (line.startsWith("PASS ")) receipts.push(line.slice(5));
    }
  } finally {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 4 });
  }
  const file = join(output, "results.jsonl");
  const rows = fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
  const passed = rows.filter(r => r.status === "pass");
  const valid = !error && receipts.length === passed.length && passed.every(r => receipts.filter(id => id === r.id).length === 1);
  if (!valid) {
    error = true;
    for (const row of passed) {
      row.status = "fail";
      row.reason = "Termination or missing Studio PASS receipt";
    }
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row) + "\n").join(""));
  }
  fs.writeFileSync(join(output, "receipts.json"), JSON.stringify(receipts));
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  for (const row of rows) assert(plan.some((e) => e.id === row.id));
  for (const { id, key, flow, axes } of plan)
    if (!rows.some((r) => r.id === id)) {
      error = true;
      fs.appendFileSync(
        file,
        JSON.stringify({
          v: 1,
          id,
          suite: "journey",
          flow,
          axes: {
            language: LOCALE.split("-")[0],
            locale: LOCALE,
            theme: THEME,
            webCommit: WEB_SHA,
            backend: "local",
            authentication: "simulated",
            ...axes,
          },
          features: [evidence(key, "result", axes).feature],
          status: "not-run",
          reason: "Electron exited before recording this case",
          evidence: "electron",
          platform,
          commit: CLIENT_SHA,
          ms: 0,
          attempt,
          steps: [],
        }) + "\n",
      );
    }
  console.log(
    prefix,
    rows.length,
    "of",
    plan.length,
    "executed",
    rows.filter((r) => r.status === "pass").length,
    "passed",
  );
  if (error || rows.some((r) => r.status !== "pass")) process.exitCode = 1;
}
