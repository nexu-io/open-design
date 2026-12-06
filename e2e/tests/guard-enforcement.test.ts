import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  checkContractsEsmSpecifiers,
  checkContractsPurity,
  checkCrossAppPrivateImports,
  checkDeviceFramesContract,
  checkE2eImportLanes,
  checkGenericPackagesNeutrality,
  checkLandingPageBoundaries,
  checkNoHandbuiltStampArgs,
  checkNoNewTsNocheck,
  checkRemovedPathsAndRefs,
  checkRootScriptsBoundary,
  checkSidecarBusinessIsolation,
  checkToolsLayout,
  checkToolsPackResourceBoundary,
  runAllGuards,
} from "../../scripts/guard.ts";

const tempDirs: string[] = [];

async function makeTempRepo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "od-guard-test-"));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(dir, relPath);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, "utf8");
  }
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("scripts/guard.ts enforcement", () => {
  it("passes every check on the active repository", async () => {
    const results = await runAllGuards();
    for (const result of results) {
      expect(result.violations, `check "${result.name}" failed`).toEqual([]);
      expect(result.passed, `check "${result.name}" passed`).toBe(true);
    }
  });

  it("rejects forbidden root lifecycle and aggregate scripts", async () => {
    const repo = await makeTempRepo({
      "package.json": JSON.stringify({
        scripts: { guard: "x", typecheck: "x", "tools-dev": "x", "tools-pack": "x", dev: "bad", test: "bad" },
      }),
    });
    const res = await checkRootScriptsBoundary(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.length).toBe(2);
  });

  it("rejects restored legacy directories and NEXT_PORT usage", async () => {
    const repo = await makeTempRepo({
      "apps/nextjs/index.ts": "export const x = 1;\n",
      "tools/dev/src/port.ts": "export const port = process.env.NEXT_PORT;\n",
    });
    const res = await checkRemovedPathsAndRefs(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.some((v) => v.includes("apps/nextjs"))).toBe(true);
    expect(res.violations.some((v) => v.includes("NEXT_PORT"))).toBe(true);
  });

  it("enforces packages/contracts purity against Node, Express, DOM, and @open-design imports", async () => {
    const repo = await makeTempRepo({
      "packages/contracts/package.json": JSON.stringify({ dependencies: { express: "^4.0.0" } }),
      "packages/contracts/tsconfig.json": JSON.stringify({ compilerOptions: { lib: ["ES2022", "DOM"], types: ["node"] } }),
      "packages/contracts/src/bad.ts": 'import fs from "node:fs";\nexport { fs };\n',
    });
    const res = await checkContractsPurity(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.length).toBeGreaterThanOrEqual(4);
  });

  it("enforces generic neutrality for packages/sidecar and packages/platform", async () => {
    const repo = await makeTempRepo({
      "packages/sidecar/src/index.ts": 'import { APP_KEYS } from "@open-design/sidecar-proto";\nexport const k = APP_KEYS;\n',
      "packages/platform/src/index.ts": 'export const flag = "--od-stamp-app";\n',
    });
    const res = await checkGenericPackagesNeutrality(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.length).toBe(2);
  });

  it("blocks cross-app private src imports and daemon imports from apps/web", async () => {
    const repo = await makeTempRepo({
      "apps/daemon/src/secret.ts": "export const secret = 1;\n",
      "apps/web/src/leak.ts": 'import { secret } from "../../daemon/src/secret";\nimport db from "better-sqlite3";\nexport { secret, db };\n',
    });
    const res = await checkCrossAppPrivateImports(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.length).toBe(2);
  });

  it("blocks sidecar imports from web and daemon business logic while allowing daemon/src/sidecar", async () => {
    const repo = await makeTempRepo({
      "apps/web/src/feature.ts": 'import { x } from "@open-design/sidecar";\nexport { x };\n',
      "apps/daemon/src/feature.ts": 'import { y } from "@open-design/sidecar-proto";\nexport { y };\n',
      "apps/daemon/src/sidecar/entry.ts": 'import { z } from "@open-design/sidecar-proto";\nexport { z };\n',
    });
    const res = await checkSidecarBusinessIsolation(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.length).toBe(2);
  });

  it("blocks hand-built --od-stamp-* flags outside packages/sidecar-proto", async () => {
    const repo = await makeTempRepo({
      "tools/pack/src/launcher.ts": 'export const args = ["--od-stamp-namespace=test"];\n',
      "packages/sidecar-proto/src/index.ts": 'export const flag = "--od-stamp-namespace";\n',
    });
    const res = await checkNoHandbuiltStampArgs(repo);
    expect(res.passed).toBe(false);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0]).toContain("tools/pack/src/launcher.ts");
  });

  it("enforces apps/landing-page static output, no src/, no @open-design/* imports, and no mirrored PNGs", async () => {
    const repo = await makeTempRepo({
      "apps/landing-page/package.json": JSON.stringify({ dependencies: { "@open-design/web": "workspace:*" } }),
      "apps/landing-page/astro.config.ts": 'export default { output: "server" };\n',
      "apps/landing-page/src/bad.ts": "export const a = 1;\n",
      "apps/landing-page/public/assets/hero.png": "fake-png",
    });
    const res = await checkLandingPageBoundaries(repo);
    expect(res.passed).toBe(false);
    expect(res.violations.length).toBe(4);
  });

  it("enforces e2e import lanes and tools/pack resource isolation", async () => {
    const repo = await makeTempRepo({
      "e2e/ui/bad.test.ts": 'import { describe } from "vitest";\nexport { describe };\n',
      "e2e/tests/bad.test.ts": 'import React from "react";\nexport { React };\n',
      "tools/pack/src/icon.ts": 'export const p = "docs/assets/logo.png";\n',
    });
    expect((await checkE2eImportLanes(repo)).violations).toHaveLength(2);
    expect((await checkToolsPackResourceBoundary(repo)).violations).toHaveLength(1);
  });

  it("enforces self-contained device frames and optional tools/AGENTS.md", async () => {
    const repo = await makeTempRepo({
      "assets/frames/bad.html": '<link href="https://fonts.example.com/a.css" />',
      "tools/dev/index.ts": "",
      "tools/pack/index.ts": "",
    });
    const frameRes = await checkDeviceFramesContract(repo);
    expect(frameRes.passed).toBe(false);
    expect(frameRes.violations).toHaveLength(2);
    const toolsRes = await checkToolsLayout(repo);
    expect(toolsRes.passed).toBe(true);
  });

  it("enforces explicit .js ESM specifiers in packages/contracts and blocks new @ts-nocheck files", async () => {
    const repo = await makeTempRepo({
      "packages/contracts/src/index.ts": "export * from './tasks';\n",
      "packages/platform/src/untyped.ts": "// @ts-nocheck\nexport const x = 1;\n",
    });
    const esmRes = await checkContractsEsmSpecifiers(repo);
    expect(esmRes.passed).toBe(false);
    expect(esmRes.violations).toHaveLength(1);
    const nocheckRes = await checkNoNewTsNocheck(repo);
    expect(nocheckRes.passed).toBe(false);
    expect(nocheckRes.violations).toHaveLength(1);
  });
});
