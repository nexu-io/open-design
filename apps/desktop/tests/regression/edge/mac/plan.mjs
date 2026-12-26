import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const pool = {
  zh: "中文", ja: "日本語", ko: "한글", ar: "عربي", emoji: "💻🌕", nfc: "Café", nfd: "Cafe\u0301",
  spaces: " 前  后 ", quotes: "'\"", symbols: "& % ! ^ ( ) [ ] $ ` ; #", hidden: ".app", dot: "app.",
  con: "CON", nul: "NUL", com: "COM1", punctuation: ":*?<>|\\", upper: "Case", lower: "case",
  max: "x".repeat(255), long: ["x".repeat(144), "y".repeat(130)].join("/"),
};
// Extra minimal repro components are kept outside the random pool so old seeds replay unchanged.
export const components = { ...pool, backslash: "\\", caret: "^" };
const portable = ["stage", "download", "verify", "collision", "link", "missing", "file", "denied"];
export const signed = ["pre-swap", "signed-download", "signed-verify", "upgrade", "unpack", "replace", "restart", "rollback", "two-copies"];
export const locations = ["path-home", "path-rename", "path-image", "path-case-sensitive", "path-no-write", "path-downloads", "path-translocation-path", "full"];
export const isolated = ["only-install", "only-home", "only-cwd", "plain-control"];
const native = [...isolated, ...locations, "invalid", "dialog", "busy", "quarantine", "detach", "dmg", "home", "system", "overwrite", "reinstall", "rename", "case-sensitive",
  "read-only", "image", "translocation-path", "downloads", "no-write", ...signed];
export const unavailable = {
  windows: "8.3, UNC, mapped drives and junctions require Windows.",
  removable: "Physical external volume and hot unplug need a disposable device.",
  cloud: "No isolated File Provider domain for cloud placeholders.",

};
const hash = value => createHash("sha256").update(value).digest("hex");
export function generate(seed, count, history = []) {
  const all = new Map();
  function add(action, parts) {
    assert([...portable, ...native, ...Object.keys(unavailable)].includes(action));
    assert(Array.isArray(parts) && parts.length <= 4 && parts.every(k => Object.hasOwn(components, k)));
    const family = portable.includes(action) ? "risk" : "journey";
    const key = action + "." + hash(JSON.stringify(parts)).slice(0, 16);
    all.set(key, { action, parts, family, key });
  }
  for (const action of [...portable, ...native, ...Object.keys(unavailable)]) if (!isolated.includes(action)) add(action, ["zh", "emoji"]);
  add("plain-control", []);
  for (const key of isolated) {
    if (key !== "plain-control") {
      // The internal smoke profile lives under cwd. Keep the cwd probe above 260 bytes
      // without exceeding SQLite's separate database filename limit.
      for (const parts of [["symbols"], ["punctuation"], key === "only-cwd" ? ["long"] : ["long", "long"]]) add(key, parts);
    }
  }
  for (const n of ["nfc", "nfd", "zh", "emoji", "spaces", "max", "long"]) {
    add("path-home", [n]);
    add("home", [n]);
  }
  const names = Object.keys(pool);
  names.forEach((name, i) => add(portable[i % 4], [name]));
  for (const s of new Set(["20261226", ...seed.split(",")])) {
    const start = all.size;
    const limit = s === "20261226" && seed !== s ? Math.min(Math.max(count, 12), 100) : count;
    for (let i = 0; i < limit || (limit >= 1000 && all.size - start < limit); i++) {
      const bytes = Buffer.from(hash(s + ":" + i), "hex");
      const actions = i >= 100 ? [...portable, "path-home", "path-rename", "path-no-write", "path-downloads", "path-translocation-path"] : [...portable, "home", "overwrite", "rename", "reinstall", "case-sensitive", "upgrade"];
      add(actions[bytes[0] % actions.length], Array.from(bytes.subarray(2, 3 + bytes[1] % 4), n => names[n % names.length]));
    }
  }
  for (const dir of history) for (const name of readdirSync(dir).sort()) {
    if (name === "seeds.json" || !name.endsWith(".json")) continue;
    const { action, parts } = JSON.parse(readFileSync(join(dir, name)));
    add(action, parts);
  }
  return [...all.values()];
}

// Enumerate every ordered subsequence in increasing length, preserving the failure category.
export async function minimize(parts, reproduces) {
  for (let length = 0; length < parts.length; length++) {
    for (let mask = 0; mask < 2 ** parts.length; mask++) {
      const subset = parts.filter((_, i) => mask & (1 << i));
      if (subset.length === length && await reproduces(subset)) return subset;
    }
  }
  return parts;
}

// Longest processing time first. Previous timings can override cold-start estimates.
export function distribute(plan, total, timings = {}) {
  const shards = Array.from({ length: total }, () => ({ load: 0, rows: [] }));
  function duration({ id, axes: { action } }) {
    if (Number.isFinite(timings[id]) && timings[id] > 0) return timings[id];
    if (signed.includes(action)) return action === "upgrade" ? 45000 : 60000;
    if (["case-sensitive", "image", "overwrite", "reinstall"].includes(action)) return 16000;
    if (["path-case-sensitive", "path-image", "full", "dialog"].includes(action)) return 3000;
    if (portable.includes(action) || Object.hasOwn(unavailable, action)) return 25;
    return locations.includes(action) ? 70 : 9500;
  }
  for (const row of plan.toSorted((a, b) => duration(b) - duration(a))) {
    const bucket = shards.reduce((a, b) => a.load <= b.load ? a : b);
    bucket.rows.push(row);
    bucket.load += duration(row);
  }
  return shards.map(s => s.rows);
}
