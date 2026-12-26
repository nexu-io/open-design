import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: Object.fromEntries(["out", "commit", "shard", "seed", "cases"].map(k => [k, { type: "string" }])) });
const { out, commit, shard = "1/1", seed = "20261226", cases = "32" } = values;
const [index, count] = shard.split("/").map(Number);
if (!out || !/^[a-f0-9]{40}$/.test(commit ?? "") || !/^\d+\/\d+$/.test(shard) || index < 1 || index > count ||
    !/^\d+$/.test(seed) || !/^\d+$/.test(cases) || +cases > 10000) throw Error("Invalid regression arguments");
const platform = process.platform + "-" + process.arch;
const plan = [];
function add(group, flow, variant, assertion, evidence = "electron", extra = {}) {
  plan.push({ id: ["smoke:input@" + group, variant, platform].join("-"), suite: "smoke", flow, platform,
    axes: { group, variant, fixture: "local", ...extra }, assertion, evidence });
}
for (const flow of ["quit", "account", "update"]) {
  for (const kind of ["image", "file"]) add("draft", flow, flow + "-conversation-" + kind,
    "Conversation attachment guard cancels departure and leaves the attachment in place", "electron", { kind, guard: "conversation" });
  for (const kind of ["zh", "ja", "ko", "image", "file", "space", "undo", "large", "rich", "frame", "shadow", "multiple"]) {
    add("draft", flow, flow + "-" + kind, ["space", "undo"].includes(kind)
      ? "Empty editor permits departure" : "Departure stops and the unsubmitted content remains in the editor", "electron", { kind });
  }
}
for (const variant of ["valid", "slash", "malformed", "long", "duplicate", "encoded", "newline", "chinese", "file", "web", "callback"])
  add("link", "native", variant, "Only the defined open action is accepted", "simulated");
for (const kind of ["agent", "settings"]) {
  for (const mode of ["normal", "readonly", "comment", "bom", "link", "hardlink", ...(kind === "agent" ? ["interrupted"] : [])])
    add("config", "native", kind + "-" + mode, "User configuration survives save or refusal", "simulated", { kind });
}
for (const variant of ["large", "transparent", "animated", "svg", "cross-origin"])
  add("drag", "native", variant, "Bridge sends the chosen asset handle exactly once", "simulated");
for (const variant of ["traversal", "control", "rtl", "empty", "bare", "long", "reserved", "blob", "data", "burst"])
  add("filename", "download", variant, "Save stays in the requested directory with overwrite confirmation or rejects data", "simulated");
for (const variant of ["rfc5987", "copies", "sparse", "short", "redirect", "zero"])
  add("transfer", "download", variant, "Local transfer preserves bytes and existing files, incomplete responses never complete");
add("startup", "native", "activation", "Early activation and 1000 repeat events focus only once", "simulated");
for (const variant of ["expired", "duplicate"]) add("login", "login", variant,
  "Cancelled or declined loopback sign-in cannot be reused", "electron", { backend: "simulated" });
for (const variant of ["tiny", "font", "zoom", "rtl", "long"])
  add("layout", "native", variant, "Recovery action remains focusable and hit-testable after scrolling");
for (const variant of ["large", "transparent", "animated", "svg", "cross-origin", "busy"])
  add("picture", "native", variant, "Context copy preserves image dimensions or reports clipboard contention");
// One-edit reproductions minimized from seed 20261226, cases 9 and 11.
for (const edits of ["2-rtl", "2-emoji"])
  add("sequence", "project", "shadow-" + edits, "A single visible shadow editor draft is detected", "electron", { edits });
let state = Number(seed) >>> 0;
function random(limit) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return Math.floor(state / 4294967296 * limit);
}
for (let i = 0; i < Number(cases); i++) {
  const edits = Array.from({ length: 2 + random(4) }, () => random(3) + "-" + ["text", "rtl", "space", "emoji", "clear"][random(5)]);
  add("sequence", "project", seed + "-" + i, "Dirty state matches visible editor contents after all edits",
    "electron", { seed, edits: edits.join(",") });
}
const rows = plan.filter((_, i) => i % count === index - 1);
if (!rows.length) throw Error("Empty shard");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "expected.json"), JSON.stringify(rows.map(({ assertion, evidence, ...row }) => row)));
const root = mkdtempSync(join(tmpdir(), "od-input-"));
const results = resolve(out, "results.jsonl");
try {
  writeFileSync(join(root, "plan.json"), JSON.stringify({ rows, commit, results }));
  writeFileSync(results, "", { flag: "wx" });
  const binary = createRequire(import.meta.url)("electron");
  const child = spawnSync(binary, [
    join(import.meta.dirname, "electron.mjs")], { stdio: "inherit", timeout: 600000, env: { ...process.env, OD_INPUT_ROOT: root } });
  const records = readFileSync(results, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
  const failures = records.filter(r => r.status !== "pass");
  console.log({ planned: rows.length, executed: records.length, failed: failures.length });
  for (const row of failures.slice(0, 40)) console.log(row.id, row.reason);
  if (child.error || child.signal || child.status !== 0 || records.length !== rows.length) process.exitCode = 2;
  else if (failures.length) process.exitCode = 1;
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
