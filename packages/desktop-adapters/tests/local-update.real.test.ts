import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import * as adapters from "@open-design/desktop-adapters";
import { checkLocalUpdate, type LocalUpdatePhase } from "./rehearsal/local-update.ts";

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
  const rechecked = await checkLocalUpdate(options);
  assert.deepEqual(rechecked, result);
  assert.deepEqual(paths, ["/latest.json", "/package.bin", "/latest.json"]);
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

it("keeps checkLocalUpdate rehearsal out of @open-design/desktop-adapters production exports", () => {
  assert.equal("checkLocalUpdate" in adapters, false);
});

it("rejects trailing-slash symlinks, parent symlinks, and mid-download TOCTOU stagingDir swaps", async (t) => {
  if (process.platform === "win32") return;
  const root = await mkdtemp(join(tmpdir(), "od-update-sym-"));
  const victim = join(root, "victim");
  const victimSub = join(victim, "sub");
  const directLink = join(root, "direct-link");
  const parentLink = join(root, "parent-link");
  await mkdir(victimSub, { recursive: true });
  await symlink(victim, directLink);
  await symlink(victim, parentLink);
  t.after(() => rm(root, { force: true, recursive: true }));

  const { options } = await fixture(t, (path, res) => {
    res.end(path === "/latest.json" ? JSON.stringify(release) : bytes);
  });

  await assert.rejects(checkLocalUpdate({ ...options, stagingDir: `${directLink}/` }));
  assert.deepEqual(await readdir(victim), ["sub"]);
  assert.deepEqual(await readdir(victimSub), []);

  await assert.rejects(checkLocalUpdate({ ...options, stagingDir: join(parentLink, "sub") }));
  assert.deepEqual(await readdir(victimSub), []);

  // TOCTOU swap while /package.bin is in flight
  const toctouDir = join(root, "live-staging");
  const movedAside = join(root, "moved-aside");
  const toctouVictim = join(root, "toctou-victim");
  await mkdir(toctouDir);
  await mkdir(toctouVictim);
  const { options: toctouOpts } = await fixture(t, (path, res) => {
    if (path === "/latest.json") {
      res.end(JSON.stringify(release));
      return;
    }
    res.write(bytes.subarray(0, 8));
    void (async () => {
      await rename(toctouDir, movedAside);
      await symlink(toctouVictim, toctouDir);
      res.end(bytes.subarray(8));
    })();
  });
  await assert.rejects(checkLocalUpdate({ ...toctouOpts, stagingDir: toctouDir }));
  assert.deepEqual(await readdir(toctouVictim), []);

  // TOCTOU swap to a brand-new real directory (inode change) during download
  const inodeDir = join(root, "inode-staging");
  const inodeMoved = join(root, "inode-moved");
  await mkdir(inodeDir);
  const { options: inodeOpts } = await fixture(t, (path, res) => {
    if (path === "/latest.json") {
      res.end(JSON.stringify(release));
      return;
    }
    res.write(bytes.subarray(0, 8));
    void (async () => {
      await rename(inodeDir, inodeMoved);
      await mkdir(inodeDir);
      res.end(bytes.subarray(8));
    })();
  });
  await assert.rejects(checkLocalUpdate({ ...inodeOpts, stagingDir: inodeDir }));
  assert.deepEqual(await readdir(inodeDir), []);

  // Pre-planted symlink at the versioned release directory inside stagingDir
  const { options: plantedOpts } = await fixture(t, (path, res) => {
    res.end(path === "/latest.json" ? JSON.stringify(release) : bytes);
  });
  const plantedVictim = join(root, "planted-victim");
  await mkdir(plantedVictim);
  await symlink(plantedVictim, join(plantedOpts.stagingDir, `${release.version}-${sha256.slice(0, 12)}`));
  await assert.rejects(checkLocalUpdate(plantedOpts));
  assert.deepEqual(await readdir(plantedVictim), []);
});

it("recovers automatically from crash leftovers and deduplicates concurrent and repeated downloads", async (t) => {
  let pkgHits = 0;
  const { options } = await fixture(t, (path, res) => {
    if (path === "/latest.json") {
      res.end(JSON.stringify(release));
      return;
    }
    pkgHits += 1;
    setTimeout(() => res.end(bytes), 30);
  });

  // Simulate SIGKILL leftover partial staging directory + stale dead-PID lockfile
  const releaseKey = `${release.version}-${sha256.slice(0, 12)}`;
  const targetDir = join(options.stagingDir, releaseKey);
  await mkdir(targetDir, { mode: 0o700 });
  await writeFile(join(targetDir, "package.part"), Buffer.from("half-written"));
  await writeFile(join(options.stagingDir, `.lock-${releaseKey}`), JSON.stringify({ pid: 999999999, createdAtMs: 0 }));

  // 10 concurrent calls (plus 1 aborted caller) recover cleanly with only 1 /package.bin download
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    checkLocalUpdate({ ...options, signal: aborted.signal }),
    (err: unknown) => err instanceof Error && err.name === "AbortError",
  );
  const results = await Promise.all(
    Array.from({ length: 10 }, () => checkLocalUpdate(options)),
  );
  assert.equal(pkgHits, 1, `Expected 1 /package.bin download, got ${String(pkgHits)}`);
  for (const res of results) {
    assert.equal(res.phase, "awaiting-install");
    assert.equal(res.version, release.version);
    assert.equal(res.filePath, join(targetDir, "package.bin"));
  }
  assert.deepEqual(await readFile(join(targetDir, "package.bin")), bytes);
  assert.deepEqual(await readdir(options.stagingDir), [releaseKey]);

  // Corrupt package.bin left by a crash is also recovered automatically
  await writeFile(join(targetDir, "package.bin"), Buffer.from("corrupt"));
  const recovered = await checkLocalUpdate(options);
  assert.equal(recovered.phase, "awaiting-install");
  assert.equal(pkgHits, 2);
  assert.deepEqual(await readFile(join(targetDir, "package.bin")), bytes);

  // Subsequent re-check reuses verified staged artifact without re-downloading /package.bin
  const rechecked = await checkLocalUpdate(options);
  assert.equal(rechecked.phase, "awaiting-install");
  assert.equal(pkgHits, 2);
});

it("isolates single-flight abort cleanup so immediate retry is never poisoned and leaves no lockfile behind", async (t) => {
  let pkgHits = 0;
  let releaseFirstPkg: (() => void) | undefined;
  let firstPkgStarted: (() => void) | undefined;
  const firstPkgReady = new Promise<void>((resolve) => {
    firstPkgStarted = resolve;
  });
  const { options } = await fixture(t, (path, res) => {
    if (path === "/latest.json") {
      res.end(JSON.stringify(release));
      return;
    }
    pkgHits += 1;
    if (pkgHits === 1) {
      res.writeHead(200, { "Content-Length": String(bytes.length) });
      res.write(bytes.subarray(0, 4));
      firstPkgStarted?.();
      const timer = setTimeout(() => res.end(bytes.subarray(4)), 2_000);
      releaseFirstPkg = () => clearTimeout(timer);
      res.on("close", () => clearTimeout(timer));
      return;
    }
    res.end(bytes);
  });
  t.after(() => releaseFirstPkg?.());

  // D1: Caller 1 aborts mid-download; at rejection time lock is already gone and Caller 2 succeeds
  const ac1 = new AbortController();
  const p1 = checkLocalUpdate({ ...options, signal: ac1.signal });
  await firstPkgReady;
  ac1.abort();
  await assert.rejects(p1, (err: unknown) => err instanceof Error && err.name === "AbortError");
  assert.deepEqual(await readdir(options.stagingDir), []);

  const caller2Res = await checkLocalUpdate(options);
  assert.equal(caller2Res.phase, "awaiting-install");
  assert.deepEqual(await readFile(caller2Res.filePath), bytes);
  assert.deepEqual(await readdir(options.stagingDir), [`${release.version}-${sha256.slice(0, 12)}`]);

  // D2: When two callers share a single-flight download and only Caller 1 aborts, Caller 2 succeeds with 1 fetch
  await rm(join(options.stagingDir, `${release.version}-${sha256.slice(0, 12)}`), { recursive: true, force: true });
  let d2PkgHits = 0;
  let d2Started: (() => void) | undefined;
  const d2Ready = new Promise<void>((resolve) => {
    d2Started = resolve;
  });
  let finishD2: (() => void) | undefined;
  const { options: d2Options } = await fixture(t, (path, res) => {
    if (path === "/latest.json") {
      res.end(JSON.stringify(release));
      return;
    }
    d2PkgHits += 1;
    res.writeHead(200, { "Content-Length": String(bytes.length) });
    res.write(bytes.subarray(0, 4));
    d2Started?.();
    finishD2 = () => res.end(bytes.subarray(4));
  });
  const d2Ac = new AbortController();
  const d2Caller1 = checkLocalUpdate({ ...d2Options, signal: d2Ac.signal });
  const d2Caller2 = checkLocalUpdate(d2Options);
  await d2Ready;
  d2Ac.abort();
  await assert.rejects(d2Caller1, (err: unknown) => err instanceof Error && err.name === "AbortError");
  finishD2?.();
  const d2Res = await d2Caller2;
  assert.equal(d2Res.phase, "awaiting-install");
  assert.equal(d2PkgHits, 1);
  assert.deepEqual(await readFile(d2Res.filePath), bytes);
});

it("does not steal a freshly opened 0-byte lockfile during the holder write window", async (t) => {
  const { options } = await fixture(t, (path, res) => {
    res.end(path === "/latest.json" ? JSON.stringify(release) : bytes);
  });
  const releaseKey = `${release.version}-${sha256.slice(0, 12)}`;
  const lockPath = join(options.stagingDir, `.lock-${releaseKey}`);

  // D4: Simulate holder right after open("wx") before writeFile completes
  const holderFh = await open(lockPath, "wx", 0o600);
  let holderClosed = false;
  t.after(async () => {
    if (!holderClosed) await holderFh.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
  });

  const beforeNlink = (await holderFh.stat()).nlink;
  assert.equal(beforeNlink, 1);

  let processBSettled = false;
  const processB = checkLocalUpdate(options).finally(() => {
    processBSettled = true;
  });

  await new Promise((r) => setTimeout(r, 150));
  const afterWindowNlink = (await holderFh.stat()).nlink;
  assert.equal(afterWindowNlink, 1, "Fresh 0-byte lockfile must not be unlinked during write window");
  assert.equal(processBSettled, false);

  await holderFh.writeFile(JSON.stringify({ pid: process.pid, createdAtMs: Date.now() }));
  await holderFh.close();
  holderClosed = true;

  await new Promise((r) => setTimeout(r, 100));
  assert.equal(processBSettled, false, "Process B must wait while live holder owns the lock");

  await unlink(lockPath);
  const res = await processB;
  assert.equal(res.phase, "awaiting-install");
  assert.deepEqual(await readFile(res.filePath), bytes);
});

it("cleans orphan .staging-* crash leftovers and recovers from recycled live-PID stale lockfiles", async (t) => {
  const { options } = await fixture(t, (path, res) => {
    res.end(path === "/latest.json" ? JSON.stringify(release) : bytes);
  });
  const releaseKey = `${release.version}-${sha256.slice(0, 12)}`;
  const lockPath = join(options.stagingDir, `.lock-${releaseKey}`);

  // D3a: Orphan .staging-crash123 directory + abandoned 0-byte lockfile
  const orphanDir = join(options.stagingDir, ".staging-crash123");
  await mkdir(orphanDir, { mode: 0o700 });
  await writeFile(join(orphanDir, "package.bin"), Buffer.from("partial"));
  await writeFile(lockPath, Buffer.alloc(0));

  const res1 = await checkLocalUpdate(options);
  assert.equal(res1.phase, "awaiting-install");
  assert.deepEqual(await readdir(options.stagingDir), [releaseKey]);

  // D3b: Stale lockfile held by a recycled live PID (30 days old) recovers without 5s timeout
  await rm(join(options.stagingDir, releaseKey), { recursive: true, force: true });
  await writeFile(
    lockPath,
    JSON.stringify({ pid: process.pid, createdAtMs: Date.now() - 30 * 86_400_000 }),
  );
  const startedAt = Date.now();
  const res2 = await checkLocalUpdate(options);
  const elapsedMs = Date.now() - startedAt;
  assert.equal(res2.phase, "awaiting-install");
  assert.ok(elapsedMs < 2_000, `Expected fast recovery from 30d stale lock, took ${String(elapsedMs)}ms`);
  assert.deepEqual(await readdir(options.stagingDir), [releaseKey]);
});
