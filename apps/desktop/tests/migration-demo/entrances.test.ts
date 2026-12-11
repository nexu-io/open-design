import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicJson, fixturePaths, nextId, oldId } from "../../src/migration-demo/fixture.js";
import { assertEntrancePlan, planEntrances, readDeclaredSchemes, restoreEntrances, swapEntrances } from "../../src/migration-demo/entrances.js";

const cleanup: string[] = [];
afterEach(() => { for (const root of cleanup.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(urlTypes: unknown, protocols: Record<string, string>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "od-inplace-demo-"));
  cleanup.push(root);
  atomicJson(join(root, "fixture.json"), { nextProfile: root });
  const paths = fixturePaths(root);
  const contents = join(paths.active, "Contents");
  mkdirSync(contents, { recursive: true });
  const plist = join(contents, "Info.plist");
  writeFileSync(plist, '<?xml version="1.0"?><plist version="1.0"><dict></dict></plist>');
  if (urlTypes !== undefined) execFileSync("/usr/bin/plutil", ["-replace", "CFBundleURLTypes", "-json", JSON.stringify(urlTypes), plist]);
  const before = { dock: { path: paths.active, owner: oldId }, shortcut: { path: paths.active, owner: oldId }, protocols };
  atomicJson(paths.registry, before);
  return { paths, before };
}

describe.skipIf(process.platform !== "darwin")("installed protocol declarations in disposable fixture", () => {
  for (const scheme of [undefined, "opendesign", "od"]) {
    it(`takes over and restores exactly ${scheme ?? "no declared"} schemes`, () => {
      const other = { unrelated: "another.app" };
      const { paths, before } = fixture(scheme ? [{ CFBundleURLSchemes: [scheme] }] : undefined,
        { ...other, ...(scheme ? { [scheme]: oldId } : {}) });
      const plan = planEntrances(paths);
      expect(plan.schemes).toEqual(scheme ? [scheme] : []);
      expect(plan.after.protocols).toEqual({ ...other, ...(scheme ? { [scheme]: nextId } : {}) });
      expect(plan.after.protocols).not.toHaveProperty("openmotion");
      atomicJson(paths.registryBackup, plan.before);
      renameSync(paths.active, paths.backup);
      swapEntrances(paths, plan, () => {}, () => {});
      expect(JSON.parse(readFileSync(paths.registry, "utf8"))).toEqual(plan.after);
      renameSync(paths.backup, paths.active);
      restoreEntrances(paths, plan);
      expect(JSON.parse(readFileSync(paths.registry, "utf8"))).toEqual(before);
      // Crash between intent and write (already before): no mutation.
      restoreEntrances(paths, plan);
    });
  }

  it("rejects missing, wrong or undeclared ownership before any replacement", () => {
    const examples = [
      fixture([{ CFBundleURLSchemes: ["opendesign"] }], {}),
      fixture([{ CFBundleURLSchemes: ["opendesign"] }], { opendesign: "someone.else" }),
      fixture(undefined, { od: oldId }),
      fixture(undefined, { openmotion: nextId }),
    ];
    for (const { paths, before } of examples) {
      expect(() => planEntrances(paths)).toThrow("conflict");
      expect(JSON.parse(readFileSync(paths.registry, "utf8"))).toEqual(before);
    }
  });

  it("rejects unsupported, duplicated and malformed plist declarations", () => {
    for (const types of [
      [{ CFBundleURLSchemes: ["unrecognized"] }],
      [{ CFBundleURLSchemes: ["opendesign", "opendesign"] }],
      [{ CFBundleURLSchemes: [] }],
      { CFBundleURLSchemes: ["opendesign"] },
    ]) {
      const { paths } = fixture(types, {});
      expect(() => readDeclaredSchemes(paths.active)).toThrow();
    }
  });

  it("rechecks ownership and never overwrites a later registry change during recovery", () => {
    const { paths, before } = fixture([{ CFBundleURLSchemes: ["opendesign"] }], { opendesign: oldId });
    const plan = planEntrances(paths);
    atomicJson(paths.registryBackup, before);
    const changed = { ...before, protocols: { opendesign: "someone.else" } };
    atomicJson(paths.registry, changed);
    expect(() => assertEntrancePlan(paths, plan)).toThrow();
    expect(() => restoreEntrances(paths, plan)).toThrow("will not overwrite");
    expect(JSON.parse(readFileSync(paths.registry, "utf8"))).toEqual(changed);
  });

  it("clears the write intent if ownership changes while recording it", () => {
    const { paths, before } = fixture([{ CFBundleURLSchemes: ["opendesign"] }], { opendesign: oldId });
    const plan = planEntrances(paths);
    renameSync(paths.active, paths.backup);
    const changed = { ...before, protocols: { opendesign: "someone.else" } };
    let intent = false;
    expect(() => swapEntrances(paths, plan, () => {
      intent = true;
      atomicJson(paths.registry, changed);
    }, () => { intent = false; })).toThrow("changed before replacement");
    expect(intent).toBe(false);
    expect(JSON.parse(readFileSync(paths.registry, "utf8"))).toEqual(changed);
  });
});
