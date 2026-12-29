import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { connect } from "node:net";
import { prepareUpdate, readUpdateAttempt, UpdateInstallFailure } from "../dist/index.js";

async function reportFailure(install: Promise<void>) {
  const failure = await install.catch(error => error);
  assert.ok(failure instanceof UpdateInstallFailure);
  assert.match(failure.cause.message, /spawn failed/);
  await failure.acknowledge();
}

it("authenticates the helper and preserves Windows handoffs even if the reply is lost", async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "handoff-")));
  const record = join(root, "update-recovery.json");
  const previous = "1.0.0-beta.9", next = "1.0.0-beta.10";
  const original = process.env.SystemRoot;
  t.after(() => {
    if (original === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = original;
    childProcess.execFile = originalExec;
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });
  process.env.SystemRoot = root;
  let fail = false, launches = 0, commits = 0;
  let response = "ack", previousProof = "";
  let received = Promise.withResolvers<void>();
  const originalExec = childProcess.execFile;
  childProcess.execFile = (...args) => args.at(-1)(null, "", "");
  const calls: Array<{ script: string; expiry: string }> = [];
  t.mock.method(childProcess, "spawn", (_file, args, { env }) => {
    launches++;
    assert.equal(existsSync(record), false);
    assert.ok(args.join(" ").length < 2048);
    assert.ok(env.OD_SCRIPT.length < 20000);
    assert.match(args.at(-1), /CreateNoWindow = \$true/);
    assert.ok(!args.join(" ").includes(env.OD_SETUP));
    const helper = Object.assign(new EventEmitter(), { unref() {} });
    if (fail) queueMicrotask(() => helper.emit("error", Error("spawn failed")));
    else {
      received = Promise.withResolvers<void>();
      const pipe = connect("\\\\.\\pipe\\" + env.OD_PIPE, () => {
        assert.ok(env.OD_READY && env.OD_READY !== previousProof && !args.join(" ").includes(env.OD_READY));
        if (response === "wrong peer") return pipe.write(previousProof);
        previousProof = env.OD_READY;
        pipe.write(env.OD_READY.slice(0, 8));
        setImmediate(() => pipe.write(env.OD_READY.slice(8)));
      });
      pipe.on("data", chunk => {
        commits++;
        if (response === "ack") pipe.write(Buffer.of(2));
        if (response === "disconnect") pipe.end();
        assert.deepEqual(JSON.parse(readFileSync(record, "utf8")).data, { previous, next, pending: true });
        calls.push({ script: Buffer.from(env.OD_SCRIPT, "base64").toString("utf16le"), expiry: chunk.toString().trim().split(" ")[1] });
      });
      pipe.once("close", received.resolve);
    }
    return helper;
  });
  syncBuiltinESMExports();
  const target = { platform: "win32", arch: "x64", version: previous };
  const now = Date.now();
  const prepare = () => prepareUpdate({
    file: join(root, "Setup.exe"), item: { ...target, version: next, notAfterMs: now + 60000 }, async dispose() {},
  }, target, { dataRoot: root }, new AbortController().signal);
  await (await prepare()).discard();
  assert.equal(existsSync(record), false);
  mkdirSync(record);
  await assert.rejects((await prepare()).install(), /non-regular|not a regular file/);
  assert.equal(launches, 0);
  rmSync(record, { recursive: true });
  async function start() {
    const pending = await prepare();
    const assertReady = await pending.start();
    await pending.recheck(new AbortController().signal);
    assertReady();
    return pending;
  }
  fail = true;
  await assert.rejects(start(), /did not start/);
  assert.equal(readUpdateAttempt(root), undefined);
  fail = false;
  await (await start()).discard();
  await received.promise;
  assert.equal(commits, 0);
  response = "wrong peer";
  await assert.rejects(start(), /did not start/);
  await received.promise;
  assert.equal(readUpdateAttempt(root), undefined);
  for (response of ["ack", "timeout", "disconnect"]) {
    await (await start()).install(now + (response === "ack" ? 30000 : 90000));
    await received.promise;
    const attempt = readUpdateAttempt(root)!;
    assert.deepEqual([attempt.previous, attempt.next], [previous, next]);
    await attempt.acknowledge();
    assert.equal(existsSync(record), false);
    assert.equal(readUpdateAttempt(root), undefined);
  }
  const pending = await start();
  const expired = await pending.install(now).catch(error => error);
  assert.ok(expired instanceof UpdateInstallFailure);
  assert.match(expired.cause.message, /Update expired/);
  await expired.acknowledge();
  await pending.discard();
  await received.promise;
  assert.equal(launches, 7);
  assert.equal(commits, 3);
  assert.deepEqual(calls.map(c => c.expiry), [String(now + 30000), String(now + 60000), String(now + 60000)]);
  assert.doesNotMatch(calls[0].script, /MoveDirectory/);
  assert.match(calls[0].script, /try \{\s+if .*OD_EXPIRY.*\s+\$child = Start-Process/);
  assert.match(calls[0].script, /catch \{\s+CheckVersion \$env:OD_CURRENT_VERSION[\s\S]+Start-Process -FilePath \$exe/);
  for (const bad of ["{", " ".repeat(4097), JSON.stringify({
    minReaderVersion: 1, writerVersion: 2, data: { previous, next, pending: true },
  })]) {
    writeFileSync(record, bad);
    assert.equal(readUpdateAttempt(root), undefined);
    assert.equal(readFileSync(record, "utf8"), bad);
  }
});

it("does not repeat a rejected helper launch after real read-only cleanup failure", async t => {
  if (process.platform === "win32" || process.getuid?.() === 0) return t.skip("requires POSIX permissions");
  const { chmodSync, unlinkSync } = await import("node:fs");
  const { handOffUpdate } = await import("../dist/updater/recovery.js");
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "locked-update-")));
  mkdirSync(join(root, "profile"));
  const path = join(root, "update-recovery.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  try {
    await reportFailure(handOffUpdate(root, "1.0.0-beta.9", "1.0.0-beta.10", "win32", async () => {
      chmodSync(root, 0o500);
      assert.throws(() => unlinkSync(path), { code: "EACCES" });
      throw Error("spawn failed");
    }));
    assert.ok(existsSync(path));
  } finally { chmodSync(root, 0o700); }
  assert.equal(readUpdateAttempt(root), undefined, "already reported at quit");
});

it("a delayed acknowledgement cannot consume another handoff to the same version", async t => {
  const { handOffUpdate } = await import("../dist/updater/recovery.js");
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "update-race-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const handoff = () => handOffUpdate(root, "1.0.0-beta.9", "1.0.0-beta.10", "win32", async () => {});
  await handoff();
  const first = readUpdateAttempt(root)!;
  await handoff();
  await first.acknowledge();
  const second = readUpdateAttempt(root)!;
  assert.equal(second.next, "1.0.0-beta.10");
  await second.acknowledge();
  assert.equal(readUpdateAttempt(root), undefined);
});

it("retries sharing violations only and records a receipt for permanent failures", async t => {
  const { default: fs } = await import("node:fs");
  const { handOffUpdate } = await import("../dist/updater/recovery.js");
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "update-retry-")));
  mkdirSync(join(root, "profile"));
  const path = join(root, "update-recovery.json");
  const unlink = fs.unlinkSync;
  let code = "EBUSY", attempts = 0;
  t.mock.method(fs, "unlinkSync", file => {
    if (file !== path) return unlink(file);
    attempts++;
    throw Object.assign(Error(), { code });
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); rmSync(root, { recursive: true, force: true }); });
  for (const failure of ["EBUSY", "EROFS"]) {
    await handOffUpdate(root, "1.0.0-beta.9", "1.0.0-beta.10", "win32", async () => {});
    code = failure;
    attempts = 0;
    await readUpdateAttempt(root)!.acknowledge();
    assert.equal(attempts, code === "EBUSY" ? 3 : 1);
    assert.equal(readUpdateAttempt(root), undefined);
  }
});
