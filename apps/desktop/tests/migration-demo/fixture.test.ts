import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudJob } from "../../src/migration-demo/cloud.js";
import { atomicJson, fixturePaths, hash, prepareDirectories, selectedBytes, snapshotProjects, validateFixture } from "../../src/migration-demo/fixture.js";

// The byte-identical fixture catalogue is also used by the Next demo receiver.
const classification = JSON.parse(readFileSync(new URL("./fixtures/data-classification.json", import.meta.url), "utf8")) as {
  selected: { sourceProjectId: string; title: string; archive: Record<string, string> };
  excluded: { id: string; path: string; content: string }[];
  otherProjects: string[];
  pendingAcceptance: { id: string; side: string; reason: string }[];
};

const cleanup: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true });
});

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

  it("X01/X02/U01: exports and sends only the selected synthetic composition, leaving excluded and unselected data intact", async () => {
    const paths = makeFixture();
    for (const entry of classification.excluded) {
      const file = join(paths.root, entry.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, entry.content, { mode: 0o600 });
    }
    const otherFiles = classification.otherProjects.map(id =>
      join(paths.projects, id, id === "local-only" ? "notes.txt" : "index.html"));
    const otherBytes = otherFiles.map(file => hash("sha256", readFileSync(file)));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const preview = snapshotProjects(paths);
    expect(fetch).not.toHaveBeenCalled();
    const selected = preview.filter(p => p.sourceProjectId === classification.selected.sourceProjectId);
    expect(selected).toHaveLength(1);
    const project = selected[0]!;
    expect(project.title).toBe(classification.selected.title);
    const bytes = selectedBytes(paths, project);
    const archive = join(paths.exports, project.sourceProjectId + ".zip");
    expect(execFileSync("/usr/bin/unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n"))
      .toEqual(Object.keys(classification.selected.archive));
    for (const [file, contents] of Object.entries(classification.selected.archive)) {
      expect(execFileSync("/usr/bin/unzip", ["-p", archive, file], { encoding: "utf8" })).toBe(contents);
    }
    expect(hash("sha256", bytes)).toBe(project.archiveSha256);
    expect(JSON.stringify(selected)).not.toContain("/synthetic/user/");
    expect(JSON.stringify(selected)).not.toContain(paths.root);
    const identity = {
      state: "confirmed", userId: "synthetic-user", workspaceId: "synthetic-workspace",
      projects: [{ sourceProjectId: project.sourceProjectId, title: project.title, state: "pending" }],
    };
    const imported = { ...identity, state: "ready",
      projects: [{ ...identity.projects[0]!, state: "imported", projectId: "synthetic-cloud-copy" }],
    };
    fetch
      .mockResolvedValueOnce(Response.json({ state: "pairing" }))
      .mockResolvedValueOnce(Response.json(identity))
      .mockResolvedValueOnce(Response.json({ ticket: "synthetic-ticket-placeholder" }))
      .mockResolvedValueOnce(Response.json({ state: "imported", projectId: "synthetic-cloud-copy" }))
      .mockResolvedValueOnce(Response.json(imported));
    const job = new CloudJob({
      jobId: randomUUID(), projects: selected, manifestHash: hash("sha256", JSON.stringify(selected)),
    }, randomUUID());
    await job.begin();
    await job.upload(paths, project, identity);
    await job.finalize(identity);
    const begin = JSON.parse(fetch.mock.calls[0]![1].body);
    expect(begin.projects).toEqual(selected);
    expect(Object.keys(begin.projects[0]).sort()).toEqual(["archiveSha256", "bytes", "sourceProjectId", "title"]);
    expect(Object.keys(begin).sort()).toEqual(["jobId", "manifestHash", "pairingChallenge", "projects", "sourceInstallation"]);
    const uploads = fetch.mock.calls.filter(call => call[1].method === "PUT");
    expect(uploads).toHaveLength(1);
    expect(String(uploads[0]![0])).toMatch(/\/upload\/poster$/);
    expect(hash("sha256", Buffer.from(uploads[0]![1].body))).toBe(project.archiveSha256);
    for (const entry of classification.excluded) {
      expect(hash("sha256", readFileSync(join(paths.root, entry.path))), entry.id).toBe(hash("sha256", entry.content));
    }
    expect(otherFiles.map(file => hash("sha256", readFileSync(file)))).toEqual(otherBytes);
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


for (const item of classification.pendingAcceptance.filter(item => item.side === "old" || item.side === "both")) {
  it.todo(item.id + ": " + item.reason);
}
