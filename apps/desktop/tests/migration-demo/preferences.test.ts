import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicJson, fixturePaths, prepareDirectories } from "../../src/migration-demo/fixture.js";
import { projectLocalPreferences, snapshotLocalPreferences, validLocalPreferences, verifyLocalPreferencesReceipt } from "../../src/migration-demo/preferences.js";

const cleanup: string[] = [];
afterEach(() => { for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true }); });
function makeFixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "od-inplace-demo-"));
  const nextProfile = mkdtempSync(join(realpathSync(tmpdir()), "openmotion-migration-demo-"));
  cleanup.push(root, nextProfile);
  atomicJson(join(root, "fixture.json"), { nextProfile });
  const paths = fixturePaths(root);
  prepareDirectories(paths);
  return paths;
}

describe("local MIG preference projection", () => {
  it("maps only the two allowed non-content keys, never the mixed config or identity", () => {
    const paths = makeFixture();
    atomicJson(paths.preferenceSource, {
      "open-design:locale": "es-ES", "open-design:locale-source": "manual",
      "open-design:config": JSON.stringify({ theme: "dark", apiKey: "SYNTHETIC_EXCLUDED", recentLinkedDirs: ["/synthetic"] }),
      installationId: "SYNTHETIC_OLD_ID", privacyDecisionAt: "SYNTHETIC_EXCLUDED",
    });
    const before = readFileSync(paths.preferenceSource);
    expect(snapshotLocalPreferences(paths)).toEqual({ locale: "es", theme: "dark" });
    expect(JSON.parse(readFileSync(paths.localPreferences, "utf8"))).toEqual({ locale: "es", theme: "dark" });
    expect(readFileSync(paths.preferenceSource)).toEqual(before);
    expect(validLocalPreferences({ locale: "en", apiKey: "SYNTHETIC_EXCLUDED" })).toBe(false);
  });
  it("leaves unsupported, auto-detected and invalid preferences at new defaults", () => {
    expect(projectLocalPreferences({ "open-design:locale": "zh-TW", "open-design:config": '{"theme":"invalid"}' })).toEqual({});
    expect(projectLocalPreferences({ "open-design:locale": "en", "open-design:locale-source": "auto" })).toEqual({});
    expect(projectLocalPreferences({ "open-design:locale": "ja", "open-design:config": "bad JSON" })).toEqual({});
    expect(projectLocalPreferences({ "open-design:locale": "ja", legacyStoredLocale: true, "open-design:config": "bad JSON" })).toEqual({ locale: "ja" });
  });
  it("rejects a symlinked source and requires the exact separate receipt", () => {
    const paths = makeFixture();
    const source = join(paths.root, "synthetic.txt");
    writeFileSync(source, "{}");
    rmSync(paths.preferenceSource);
    symlinkSync(source, paths.preferenceSource);
    expect(() => snapshotLocalPreferences(paths)).toThrow("Unsafe");
    atomicJson(paths.localPreferencesReceipt, { jobId: "job", state: "applied", preferences: { locale: "ja" } });
    expect(() => verifyLocalPreferencesReceipt(paths, "job", { locale: "ja" })).not.toThrow();
    expect(() => verifyLocalPreferencesReceipt(paths, "other", { locale: "ja" })).toThrow("mismatch");
    expect(() => verifyLocalPreferencesReceipt(paths, "job", { locale: "en" })).toThrow("mismatch");
    atomicJson(paths.localPreferencesReceipt, { jobId: "job", state: "applied", preferences: { locale: "ja", extra: "synthetic" } });
    expect(() => verifyLocalPreferencesReceipt(paths, "job", { locale: "ja" })).toThrow("mismatch");
  });
});
