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
const portable = ["stage", "download", "verify", "collision", "link", "missing", "file", "denied"];
export const signed = ["signed-download", "signed-verify", "upgrade", "unpack", "replace", "restart", "rollback", "two-copies"];
export const locations = ["path-home", "path-rename", "path-image", "path-case-sensitive", "path-no-write", "path-downloads", "path-translocation-path", "full"];
const native = [...locations, "dmg", "home", "system", "overwrite", "reinstall", "rename", "case-sensitive",
  "read-only", "image", "translocation-path", "downloads", "no-write", ...signed];
export const unavailable = {
  windows: "8.3, UNC, mapped drives and junctions require Windows.",
  invalid: "A POSIX component cannot contain slash or NUL.",
  removable: "Physical external volume and hot unplug need a disposable device.",
  cloud: "No isolated File Provider domain for cloud placeholders.",
  busy: "Open files on APFS do not impose mandatory Windows sharing locks.",
  quarantine: "No deterministic Gatekeeper translocation session on hosted runners.",
  dialog: "Offline smoke entry does not drive the interactive update dialog.",
};
const hash = value => createHash("sha256").update(value).digest("hex");
export function generate(seed, count, history = []) {
  const all = new Map();
  function add(action, parts) {
    assert([...portable, ...native, ...Object.keys(unavailable)].includes(action));
    assert(Array.isArray(parts) && parts.length <= 4 && parts.every(k => Object.hasOwn(pool, k)));
    const family = portable.includes(action) ? "risk" : "journey";
    const key = action + "." + hash(JSON.stringify(parts)).slice(0, 16);
    all.set(key, { action, parts, family, key });
  }
  for (const action of [...portable, ...native, ...Object.keys(unavailable)]) add(action, ["zh", "emoji"]);
  for (const n of ["nfc", "nfd", "zh", "emoji", "spaces", "max", "long"]) {
    add("path-home", [n]);
    add("home", [n]);
  }
  const names = Object.keys(pool);
  names.forEach((name, i) => add(portable[i % 4], [name]));
  for (const s of new Set(["20261226", ...seed.split(",")])) {
    for (let i = 0; i < (s === "20261226" ? Math.max(count, 12) : count); i++) {
      const bytes = Buffer.from(hash(s + ":" + i), "hex");
      const actions = [...portable, "home", "overwrite", "rename", "reinstall", "case-sensitive", "upgrade"];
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
