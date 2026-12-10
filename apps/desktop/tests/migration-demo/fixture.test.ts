import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicJson, fixturePaths, hash, prepareDirectories, selectedBytes, snapshotProjects, validateFixture } from "../../src/migration-demo/fixture.js";

const cleanup: string[] = [];
afterEach(() => { for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true }); });

function makeFixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "od-inplace-demo-"));
  const nextProfile = mkdtempSync(join(realpathSync(tmpdir()), "openmotion-migration-demo-"));
  cleanup.push(root, nextProfile);
  atomicJson(join(root, "fixture.json"), {
    schema: 1, installationId: randomUUID(), artifactUrl: "http://127.0.0.1:4567/next.zip",
    cloudOrigin: "http://127.0.0.1:4173", sha512: "a".repeat(128), node: process.execPath, nextProfile,
  });
  const paths = fixturePaths(root);
  prepareDirectories(paths);
  return paths;
}

describe.skipIf(process.platform !== "darwin" || process.arch !== "arm64")("synthetic migration snapshots (macOS arm64)", () => {
  it("freezes only two compatible projects with one explicitly allowed file each", () => {
    const paths = makeFixture();
    expect(validateFixture(paths.root)).toEqual(paths);
    const manifest = snapshotProjects(paths);
    expect(manifest.map(p => p.sourceProjectId)).toEqual(["poster", "story"]);
    for (const p of manifest) {
      const data = selectedBytes(paths, p);
      expect(data.length).toBe(p.bytes);
      expect(hash("sha256", data)).toBe(p.archiveSha256);
    }
    expect(() => selectedBytes(paths, { ...manifest[0]!, sourceProjectId: "local-only" })).toThrow("Non-fixture project");
  });

  it("rejects archive content changed after consent even if the digest is recomputed", () => {
    const paths = makeFixture();
    const [poster] = snapshotProjects(paths);
    const archive = join(paths.exports, "poster.zip");
    writeFileSync(join(paths.projects, "poster", "extra.txt"), "synthetic extra file");
    execFileSync("/usr/bin/zip", ["-q", archive, "extra.txt"], { cwd: join(paths.projects, "poster") });
    expect(() => selectedBytes(paths, poster!)).toThrow("Consent snapshot changed");
    const bytes = readFileSync(archive);
    expect(() => selectedBytes(paths, { ...poster!, bytes: bytes.length, archiveSha256: hash("sha256", bytes) })).toThrow("outside the synthetic fixture");
  });

  it("rejects a non-loopback artifact or cloud URL", () => {
    const paths = makeFixture();
    const cfg = JSON.parse(readFileSync(paths.config, "utf8"));
    atomicJson(paths.config, { ...cfg, artifactUrl: "https://example.invalid/next.zip" });
    expect(() => validateFixture(paths.root)).toThrow("local fixture server");
    atomicJson(paths.config, { ...cfg, cloudOrigin: "https://example.invalid" });
    expect(() => validateFixture(paths.root)).toThrow("Cloud must be loopback");
  });
});
