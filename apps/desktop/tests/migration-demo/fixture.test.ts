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
  // Deterministic subprocess stub for orchestration-only tests. The shared
  // real checker and decoder run against the frozen corpus in the local demo.
  const checker = 'const fs=require("node:fs"); const x=JSON.parse(fs.readFileSync(0,"utf8")); console.log(JSON.stringify(x.sourceKind === "unsupported" ? {outcome:"stay_on_old",reason:"UNSUPPORTED_KIND"} : x.sourceProjectId === "broken-motion" ? {outcome:"stay_on_old",reason:"MISSING_REFERENCE"} : {outcome:"eligible",version:1}));';
  const fakeDecoder = "synthetic decoder fixture";
  writeFileSync(join(root, "source-preflight.cjs"), checker);
  writeFileSync(join(root, "preflight-ffmpeg"), fakeDecoder);
  atomicJson(join(root, "fixture.json"), {
    schema: 1, installationId: randomUUID(), artifactUrl: "http://127.0.0.1:4567/next.zip",
    cloudOrigin: "http://127.0.0.1:4173", sha512: "a".repeat(128), node: process.execPath, nextProfile,
    preflightSha256: hash("sha256", checker), ffmpegSha256: hash("sha256", fakeDecoder),
  });
  const paths = fixturePaths(root);
  prepareDirectories(paths);
  return paths;
}

describe.skipIf(process.platform !== "darwin" || process.arch !== "arm64")("synthetic migration snapshots (macOS arm64)", () => {
  it("freezes only two compatible projects with one explicitly allowed file each", () => {
    const paths = makeFixture();
    expect(validateFixture(paths.root)).toEqual(paths);
    const preview = snapshotProjects(paths);
    const manifest = preview.projects;
    expect(preview.stayOnOld.map(p => [p.sourceProjectId, p.reason])).toEqual([
      ["broken-motion", "MISSING_REFERENCE"], ["design", "UNSUPPORTED_KIND"], ["deck", "UNSUPPORTED_KIND"],
      ["game", "UNSUPPORTED_KIND"], ["local-only", "UNSUPPORTED_KIND"],
    ]);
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
    const [poster] = snapshotProjects(paths).projects;
    const archive = join(paths.exports, "poster.zip");
    writeFileSync(join(paths.projects, "poster", "extra.txt"), "synthetic extra file");
    execFileSync("/usr/bin/zip", ["-q", archive, "extra.txt"], { cwd: join(paths.projects, "poster") });
    expect(() => selectedBytes(paths, poster!)).toThrow("Consent snapshot changed");
    const bytes = readFileSync(archive);
    expect(() => selectedBytes(paths, { ...poster!, bytes: bytes.length, archiveSha256: hash("sha256", bytes) })).toThrow("outside the synthetic fixture");
  });

  it("holds a changed source after consent and refuses an unverified checker", () => {
    const paths = makeFixture();
    const [poster, story] = snapshotProjects(paths).projects;
    writeFileSync(join(paths.projects, "poster", "index.html"), "changed synthetic source");
    expect(() => selectedBytes(paths, poster!)).toThrow("source changed after consent");
    writeFileSync(paths.checker, "console.log('changed checker')");
    expect(() => selectedBytes(paths, story!)).toThrow("PREFLIGHT_UNAVAILABLE");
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
