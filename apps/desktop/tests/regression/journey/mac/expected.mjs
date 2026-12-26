import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const platforms = ["darwin-arm64", "darwin-x64"];
const plan = {
  mount: ["install", "install"], copy: ["install", "install"], launch: ["install", "launch"],
  login: ["login", "browser"], project: ["project", "navigate"], type: ["project", "draft"],
  generate: ["generate", "generate"], download: ["download", "download"], save: ["download", "context", "download", "save"],
  windows: ["project", "windows"], offline: ["recover", "offline"], online: ["recover", "offline", "draft"],
  retry: ["recover", "offline"], expired: ["account", "expiry"], relogin: ["login", "browser", "expiry"], image: ["native", "context"],
  upgrade: ["update", "update", "restart"], restart: ["quit", "quit"],
  continue: ["project", "resume", "draft"], uninstall: ["uninstall", "uninstall"],
};

export function expected(platform, mode = "standard") {
  assert(platforms.includes(platform));
  assert(["standard", "replace", "feed"].includes(mode));
  const selected = mode === "standard" ? Object.entries(plan) :
    ["mount", "copy", "launch", "upgrade", "restart", "uninstall"].map(name => [name, plan[name]]);
  return selected.map(([name, [flow, ...features]]) => ({
    id: "mac." + (mode === "standard" ? "" : mode + ".") + name + "." + platform, suite: "journey", flow, platform, features,
  }));
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" }, platform: { type: "string" }, mode: { type: "string" } } });
  const rows = (values.platform ? [values.platform] : platforms).flatMap(platform => expected(platform, values.mode));
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "expected.json"), JSON.stringify(rows, null, 2) + "\n");
}

export function editorAxes(name) {
  const count = ["offline", "online", "retry"].includes(name) ? "3" :
    ["windows", "expired", "relogin", "image"].includes(name) ? "2" : "1";
  return {
    host: "stock-electron", windows: count, language: "en",
    login: name === "expired" ? "expired" : name === "relogin" ? "reauth" : "valid",
    network: name === "offline" ? "offline" : ["online", "retry"].includes(name) ? "reconnect" : "online",
    draft: ["login", "project"].includes(name) ? "none" : "unsent",
  };
}
