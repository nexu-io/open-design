import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ELECTRON_BUILDER_FILE_PATTERNS as MAC_FILE_PATTERNS } from "@/mac/constants.js";
import { MAC_PREBUNDLE_RUNTIME_DEPENDENCIES } from "@/mac/prebundle.js";
import { PREBUNDLE_RUNTIME_DEPENDENCIES } from "@/prebundle-runtime-dependencies.js";
import { ELECTRON_BUILDER_FILE_PATTERNS as WIN_FILE_PATTERNS } from "@/win/constants.js";
import { WIN_PREBUNDLE_RUNTIME_DEPENDENCIES } from "@/win/prebundle.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

function daemonDependency(name: string): string {
  const pkg = JSON.parse(
    readFileSync(join(repoRoot, "apps", "daemon", "package.json"), "utf8"),
  ) as { dependencies?: Record<string, string> };
  const pin = pkg.dependencies?.[name];
  expect(pin, `apps/daemon/package.json must declare ${name}`).toBeTruthy();
  return String(pin);
}

describe("prebundle runtime dependency pins", () => {
  // The packaged app assembles node_modules from the prebundle pins below. If a
  // pin drifts from the daemon manifest, electron-builder's pnpm collector
  // silently drops the module and the packaged daemon dies at boot with
  // ERR_MODULE_NOT_FOUND (issue #4638).
  it("keeps better-sqlite3 in lockstep with the daemon manifest", () => {
    const pin = daemonDependency("better-sqlite3");
    expect(PREBUNDLE_RUNTIME_DEPENDENCIES["better-sqlite3"]).toBe(pin);
    expect(MAC_PREBUNDLE_RUNTIME_DEPENDENCIES["better-sqlite3"]).toBe(pin);
    expect(WIN_PREBUNDLE_RUNTIME_DEPENDENCIES["better-sqlite3"]).toBe(pin);
  });

  // better-sqlite3 13.x ships N-API prebuilds for every platform (~13 MB in
  // total). The packaged app only loads the binary electron-rebuild writes to
  // build/Release, so the rest is dead weight in every installer.
  it("excludes better-sqlite3 platform prebuilds from the packaged app", () => {
    for (const patterns of [MAC_FILE_PATTERNS, WIN_FILE_PATTERNS]) {
      expect(patterns).toContain("!**/node_modules/better-sqlite3/prebuilds");
      expect(patterns).toContain("!**/node_modules/better-sqlite3/prebuilds/**");
    }
  });
});
