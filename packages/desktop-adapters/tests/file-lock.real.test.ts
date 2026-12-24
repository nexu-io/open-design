import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import { withFileLock } from "../dist/storage/file-lock.js";

const lockUrl = new URL("../dist/storage/file-lock.js", import.meta.url);
const worker = `
  import assert from "node:assert/strict";
  import { appendFileSync, readSync, writeSync } from "node:fs";
  import { withFileLock } from ${JSON.stringify(lockUrl.href)};
  const lock = process.argv[1];
  function pause() {
    writeSync(1, "paused");
    if (readSync(0, Buffer.alloc(1)) !== 1) process.exit(2);
  }
`;

function start(lock: string, script = "withFileLock(lock, 5000, pause);") {
  return spawn(process.execPath, ["--input-type=module", "-e", worker + script, lock],
    { timeout: 10_000, stdio: ["pipe", "pipe", "inherit"] });
}

async function expectSignal(child: ReturnType<typeof start>, expected: string) {
  const [ready] = await once(child.stdout, "data", { signal: AbortSignal.timeout(5_000) });
  assert.equal(String(ready), expected);
}

it("allows immediate acquisition after SIGKILL without replacing the lock database", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-kill-"));
  const lock = join(dir.path, "state.lock");
  const first = start(lock);
  try {
    await expectSignal(first, "paused");
    const inode = statSync(lock + ".sqlite").ino;
    const exited = once(first, "exit");
    first.kill("SIGKILL");
    assert.equal((await exited)[1], "SIGKILL");
    assert.equal(withFileLock(lock, 0, () => "recovered"), "recovered");
    assert.equal(statSync(lock + ".sqlite").ino, inode);
  } finally {
    first.kill();
  }
});

it("keeps a paused writer exclusive and bounds the contender's wait (J2, L2)", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-pause-"));
  const lock = join(dir.path, "state.lock");
  writeFileSync(lock + ".sqlite", "");
  const first = start(lock);
  try {
    await expectSignal(first, "paused");
    // A second SQLite connection must see the exclusive transaction even on an empty file.
    using probe = new DatabaseSync(lock + ".sqlite", { timeout: 0 });
    assert.throws(() => probe.exec("BEGIN EXCLUSIVE"), /locked|busy/i);
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", worker + `
      const started = performance.now();
      assert.throws(() => withFileLock(lock, 150, () => assert.fail("entered")), /busy.*150ms/);
      const elapsed = performance.now() - started;
      assert.ok(elapsed >= 140 && elapsed < 1000, String(elapsed));
    `, lock], { encoding: "utf8", timeout: 2_000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    const exited = once(first, "exit");
    first.stdin.end("x");
    assert.equal((await exited)[0], 0);
  } finally {
    first.kill();
  }
});

it("serializes two writers in the presence of abandoned recovery files (P1-2)", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-race-"));
  const lock = join(dir.path, "state.lock");
  const stale = JSON.stringify({ pid: 999999999 });
  writeFileSync(lock, stale);
  writeFileSync(lock + ".reclaim", stale);
  const first = start(lock, `
    withFileLock(lock, 5000, () => {
      appendFileSync(lock + ".trace", "A:ENTER ");
      pause();
      appendFileSync(lock + ".trace", "A:EXIT ");
    });
  `);
  let second: ReturnType<typeof start> | undefined;
  try {
    await expectSignal(first, "paused");
    second = start(lock, `
      assert.throws(() => withFileLock(lock, 0, () => assert.fail("entered")), /busy/);
      writeSync(1, "contended");
      withFileLock(lock, 5000, () => {
        appendFileSync(lock + ".trace", "B:ENTER ");
        appendFileSync(lock + ".trace", "B:EXIT");
      });
    `);
    const completed = Promise.all([once(first, "exit"), once(second, "exit")]);
    await expectSignal(second, "contended");
    first.stdin.end("x");
    for (const [code] of await completed) assert.equal(code, 0);
    assert.equal(readFileSync(lock + ".trace", "utf8"), "A:ENTER A:EXIT B:ENTER B:EXIT");
    assert.equal(readFileSync(lock, "utf8"), stale);
    assert.equal(readFileSync(lock + ".reclaim", "utf8"), stale);
  } finally {
    first.kill();
    second?.kill();
  }
});

it("ignores empty, dead and reused PID files without spinning or deleting them (L2, P1-1)", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-reclaim-"));
  const lock = join(dir.path, "db.lock");
  const live = JSON.stringify({ pid: process.pid });
  const dead = JSON.stringify({ pid: 999999999 });
  for (const [main, reclaim] of [["", live], [dead, live], [dead, ""], [live, dead]] as const) {
    writeFileSync(lock, main);
    writeFileSync(lock + ".reclaim", reclaim);
    // Bound even a broken synchronous retry loop from outside the process.
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", worker + `
      assert.equal(withFileLock(lock, 150, () => "recovered"), "recovered");
    `, lock], { encoding: "utf8", timeout: 1_500 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.equal(readFileSync(lock, "utf8"), main);
    assert.equal(readFileSync(lock + ".reclaim", "utf8"), reclaim);
  }
});

it("rejects symlinked lock databases and sidecars", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-link-"));
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const lock = join(dir.path, "state.lock" + suffix);
    symlinkSync(join(dir.path, "missing"), lock + ".sqlite" + suffix);
    assert.throws(() => withFileLock(lock, 0, () => assert.fail("entered")), /symlink/i);
  }
});

it("rejects async callbacks and releases the lock on exceptions", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-release-"));
  const lock = join(dir.path, "state.lock");
  let entered = false;
  // @ts-expect-error Async callbacks must also be rejected for untyped callers.
  assert.throws(() => withFileLock(lock, 0, async () => { entered = true; }), /synchronous/i);
  assert.equal(entered, false);
  // @ts-expect-error A regular function returning a promise is also asynchronous.
  assert.throws(() => withFileLock(lock, 0, () => Promise.resolve()), /synchronous/i);
  const failure = new Error("callback failure");
  assert.throws(() => withFileLock(lock, 0, () => { throw failure; }), (e) => e === failure);
  assert.equal(withFileLock(lock, 0, () => 42), 42);
});

it("allows nested locks only in strictly increasing database path order", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "lock-order-"));
  const a = join(dir.path, "a.lock");
  const b = join(dir.path, "b.lock");
  assert.equal(withFileLock(a, 0, () => withFileLock(b, 0, () => 1)), 1);
  assert.throws(() => withFileLock(b, 0, () => withFileLock(a, 0, () => 1)), /out-of-order/i);
  assert.throws(() => withFileLock(a, 0, () => withFileLock(a, 0, () => 1)), /re-entrant/i);
});
