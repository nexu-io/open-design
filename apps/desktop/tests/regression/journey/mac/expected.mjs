import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const platforms = ["darwin-arm64", "darwin-x64"];
const plan = {
  mount: ["install", "install"], copy: ["install", "install"], launch: ["install", "launch"],
  login: ["login", "browser"], project: ["project", "navigate"], type: ["project", "draft"],
  generate: ["generate", "generate"], download: ["download", "download"], save: ["download", "context", "download"],
  windows: ["project", "windows"], offline: ["recover", "offline"], online: ["recover", "offline", "draft"],
  expired: ["account", "expiry"], relogin: ["login", "browser", "expiry"], image: ["native", "context"],
  upgrade: ["update", "update", "restart"], restart: ["quit", "quit"],
  continue: ["project", "resume", "draft"], uninstall: ["uninstall", "uninstall"],
};

export function expected(platform) {
  assert(platforms.includes(platform));
  return Object.entries(plan).map(([name, [flow, ...features]]) => ({
    id: "mac." + name + "." + platform, suite: "journey", flow, platform, features,
  }));
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" }, platform: { type: "string" } } });
  const rows = values.platform ? expected(values.platform) : platforms.flatMap(expected);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "expected.json"), JSON.stringify(rows, null, 2) + "\n");
}
