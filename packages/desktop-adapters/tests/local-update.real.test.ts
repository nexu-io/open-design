import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { checkLocalUpdate, type LocalUpdatePhase } from "@open-design/desktop-adapters";

const bytes = Buffer.from("inert update test fixture");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const release = { version: "1.10.0", sha256, size: bytes.length };

async function fixture(t: TestContext, respond: (path: string, res: ServerResponse) => void) {
  const stagingDir = await mkdtemp(join(tmpdir(), "od-updates-"));
  const paths: string[] = [];
  const phases: LocalUpdatePhase[] = [];
  const server = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    paths.push(req.url!);
    respond(req.url!, res);
  });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(stagingDir, { force: true, recursive: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const options = {
    port: (server.address() as AddressInfo).port,
    stagingDir,
    currentVersion: "1.9.9",
    expectedVersion: release.version,
    expectedSha256: sha256,
    onPhase: (phase: LocalUpdatePhase) => phases.push(phase),
  };
  return { options, paths, phases };
}

it("discovers, downloads and verifies a newer pinned fixture and stops before install", async (t) => {
  const { options, paths, phases } = await fixture(t, (path, res) => {
    res.end(path === "/latest.json" ? JSON.stringify(release) : bytes);
  });
  const result = await checkLocalUpdate(options);
  assert.deepEqual(paths, ["/latest.json", "/package.bin"]);
  assert.deepEqual(phases, ["checking", "discovered", "downloading", "verifying"]);
  assert.equal(result.phase, "awaiting-install");
  assert.equal(result.version, "1.10.0");
  assert.equal(result.filePath, join(options.stagingDir, "1.10.0-" + sha256.slice(0, 12), "package.bin"));
  assert.deepEqual(await readFile(result.filePath), bytes);
  if (process.platform !== "win32") assert.equal((await stat(result.filePath)).mode & 0o777, 0o600);
  await assert.rejects(checkLocalUpdate(options), { code: "EEXIST" });
  assert.deepEqual(await readFile(result.filePath), bytes);
});

it("skips equal or older releases without fetching a package", async (t) => {
  const { options, paths } = await fixture(t, (_, res) => res.end(JSON.stringify(release)));
  for (const currentVersion of ["1.10.0", "2.0.0"]) {
    assert.deepEqual(await checkLocalUpdate({ ...options, currentVersion }), { phase: "up-to-date" });
  }
  assert.deepEqual(paths, ["/latest.json", "/latest.json"]);
  assert.deepEqual(await readdir(options.stagingDir), []);
});

it("rejects bad, short, oversized and redirected packages without staging bytes", async (t) => {
  let mode = "";
  const { options, paths } = await fixture(t, (path, res) => {
    if (path === "/latest.json") return res.end(JSON.stringify(release));
    if (mode === "redirect") return res.writeHead(302, { Location: "/unexpected" }).end();
    if (mode === "oversized") return res.end(Buffer.alloc(bytes.length + 1));
    if (mode === "short") return res.end(bytes.subarray(1));
    return res.end(Buffer.alloc(bytes.length));
  });
  for (mode of ["bad", "short", "oversized", "redirect"]) {
    await assert.rejects(checkLocalUpdate(options), /verification failed|size limit|unexpected local/i);
    assert.deepEqual(await readdir(options.stagingDir), []);
  }
  assert.deepEqual(paths, Array(4).fill(["/latest.json", "/package.bin"]).flat());
});

it("rejects untrusted metadata, invalid ports and redirects before download", async (t) => {
  let body: string | undefined;
  const { options, paths } = await fixture(t, (_, res) => {
    if (body === undefined) res.writeHead(307, { Location: "/unexpected" });
    res.end(body);
  });
  await assert.rejects(checkLocalUpdate({ ...options, port: 0 }));
  await assert.rejects(checkLocalUpdate({ ...options, port: 65536 }));
  assert.deepEqual(paths, []);
  await assert.rejects(checkLocalUpdate(options), /unexpected local/i);
  for (body of [
    "{", " ".repeat(4097), JSON.stringify({ ...release, version: "1.11.0" }),
    JSON.stringify({ ...release, sha256: "0".repeat(64) }),
    JSON.stringify({ ...release, size: 0 }), JSON.stringify({ ...release, size: 9 * 1024 * 1024 }),
    JSON.stringify({ ...release, url: "https://example.invalid" }),
  ]) {
    await assert.rejects(checkLocalUpdate(options));
  }
  assert.deepEqual(paths, Array(8).fill("/latest.json"));
  assert.deepEqual(await readdir(options.stagingDir), []);
});
