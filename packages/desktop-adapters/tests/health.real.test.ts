import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { it, type TestContext } from "node:test";
import { TelemetryGate } from "@open-design/desktop-adapters";
import { createJournal } from "../dist/telemetry/journal.js";
import { startReports } from "../dist/telemetry/reporting.js";
import { envelope } from "../dist/telemetry/sentry.js";

function fixture(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "health-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const host = { root, version: "1.0.0-beta.2", arch: "x64", chip: "arm64", target: "a".repeat(64) };
  const file = join(root, "health.json");
  const read = () => JSON.parse(readFileSync(file, "utf8")).data;
  const start = (overrides = {}) => createJournal({ ...host, ...overrides });
  return { root, host, file, read, start };
}

it("does no work without both an approved Mac destination and explicit consent", t => {
  const { root, host, start } = fixture(t);
  const mac = { ...host, product: "opendesign-unified", testBuild: false, online: () => true, packaged: true, platform: "darwin", translated: true };
  const destination = { product: mac.product, channel: "beta", purpose: "stability-v2", host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) };
  assert.equal(TelemetryGate.desktop(root, true, host.version, true, mac.product, false, mac.online), undefined);
  assert.equal(startReports(mac), undefined);
  assert.equal(startReports({ ...mac, packaged: false }, destination), undefined);
  assert.equal(startReports({ ...mac, platform: "win32" }, destination), undefined);
  assert.equal(startReports(mac, { ...destination, host: destination.host + ".invalid" }), undefined);
  const run = start();
  assert.equal(run("open", 1), "off");
  assert.equal(run("renderer.oom", 2), "off");
  assert.equal(run("next", 3), "off");
  assert.deepEqual(readdirSync(root), []);
});

it("attributes interrupted sessions to their original version, counts before dedup and settles once", t => {
  const { start, read } = fixture(t);
  const run = start();
  run("allow", 1);
  const init = run("next", 2).send;
  const session = JSON.parse(envelope(init).split("\n")[2]);
  assert.equal(session.init, true);
  assert.equal(session.attrs.environment, "beta-arm64");
  assert.deepEqual(read().queue, []);
  run("gpu.oom", 3);
  run("gpu.oom", 4);
  const resumed = start({ version: "1.0.0-beta.3" });
  assert.equal(resumed("open", 5), "on");
  assert.deepEqual(read().queue.map(p => p.kind), ["gpu.oom", "abnormal", "init"]);
  const previous = read().queue[1].session;
  assert.equal(previous.errors, 2);
  assert.equal(previous.sid, session.sid);
  assert.equal(previous.version, "1.0.0-beta.2");
  resumed("main.crashed", 6);
  resumed("exit", 7);
  assert.equal(read().current, null);
  assert.deepEqual(read().queue.slice(-2).map(p => p.kind), ["main.crashed", "crashed"]);
  assert.equal(start({ target: "b".repeat(64) })("open", 8), "off");
});

it("charges before sending, persists 429, bounds retries and rejects replay with extra fields", t => {
  const { start, read, file } = fixture(t);
  const run = start();
  run("allow", 1);
  run("next", 2);
  run("update.prepare", 3);
  const { send } = run("next", 4);
  assert.equal(read().budget.requests, 2);
  const wire = envelope(send);
  assert.match(wire, /update.prepare/);
  assert.doesNotMatch(wire, /grant|target|sid|file:|Bearer|draft|https:/);
  run({ id: send.id, status: 429, retryAfterMs: 120_000 }, 5);
  const resumed = start();
  resumed("open", 6);
  assert.deepEqual(resumed("next", 7), { wait: 119_998 });
  assert.equal(envelope(resumed("next", 120_005).send), wire);
  resumed({ id: send.id, status: 0, retryAfterMs: 0 }, 120_006);
  assert.equal(resumed("next", 122_006).send.id, send.id);
  resumed({ id: send.id, status: 500, retryAfterMs: 0 }, 122_007);
  assert.ok(!read().queue.some(p => p.id === send.id));
  const dirty = JSON.parse(readFileSync(file, "utf8"));
  dirty.data.queue[0].session.detail = "private draft";
  writeFileSync(file, JSON.stringify(dirty));
  assert.throws(() => start()("open", 122_008));
});

it("expires offline records and bounds the queue across repeated launches", t => {
  const { start, read } = fixture(t);
  start()("allow", 1);
  for (let now = 2; now < 15; now++) start()("open", now);
  assert.equal(read().queue.length, 20);
  start()("open", 86_400_020);
  assert.deepEqual(read().queue.map(p => p.kind), ["init"]);
});

for (const block of [["health"], ["health-consent"], ["health", "health-consent"]]) {
  it("withdraws independently with real lock contention on " + block.join(" and "), t => {
    const { root, start, read } = fixture(t);
    const run = start();
    run("allow", 1);
    run("update.install", 2);
    const grant = read().grant;
    const locks = block.map(name => {
      const db = new DatabaseSync(join(root, "." + name + ".json.od-lock.sqlite"));
      db.exec("BEGIN EXCLUSIVE");
      return db;
    });
    try {
      assert.equal(run("revoke", 3), block.length === 2 ? "failed" : "partial");
      assert.equal(run("next", 4), "off");
    } finally { locks.forEach(db => db.close()); }
    if (block.length === 1) assert.equal(start()("open", 5), "off");
    else assert.equal(start()("open", 5), "on"); // The UI must warn about exactly this restart hazard.
    assert.equal(run("revoke", 6), "saved");
    assert.equal(start()("open", 7), "off");
    assert.deepEqual(read().queue, []);
    run("allow", 8);
    assert.notEqual(read().grant, grant);
    assert.deepEqual(read().queue.map(p => p.kind), ["init"]);
  });
}

it("cancels an in-flight upload immediately and ignores a late reply after a fresh grant", async t => {
  const { root, host, read } = fixture(t);
  const mac = { ...host, product: "opendesign-unified", testBuild: false, online: () => true, packaged: true, platform: "darwin", translated: true };
  const destination = { product: mac.product, channel: "beta", purpose: "stability-v2", host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) };
  const calls = [];
  const reports = startReports(mac, destination, (_target, packet, signal) => {
    const reply = Promise.withResolvers();
    calls.push({ packet, signal, reply });
    return reply.promise;
  });
  await t.waitFor(() => assert.equal(reports.status, "off"));
  assert.deepEqual(readdirSync(root), []);
  reports.record("renderer.oom");
  assert.equal(await reports.consent(true), true);
  await t.waitFor(() => assert.equal(calls.length, 1));
  reports.record("update.install");
  const revoked = reports.consent(false);
  assert.ok(calls[0].signal.aborted);
  assert.equal(await revoked, true);
  assert.deepEqual(read().queue, []);
  assert.equal(await reports.consent(true), true);
  await t.waitFor(() => assert.equal(calls.length, 2));
  assert.notEqual(calls[1].packet.session.sid, calls[0].packet.session.sid);
  calls[0].reply.resolve({ status: 429, retryAfterMs: 60_000 });
  calls[1].reply.resolve({ status: 200, retryAfterMs: 0 });
  reports.record("gpu.oom");
  await t.waitFor(() => assert.equal(calls.length, 3));
  assert.equal(calls[2].packet.kind, "gpu.oom");
  reports.pause(true);
  assert.ok(calls[2].signal.aborted);
  reports.pause(false);
  await t.waitFor(() => assert.equal(calls.length, 4));
  reports.finish(true);
  assert.ok(calls[3].signal.aborted);
  await t.waitFor(() => assert.equal(read().current, null));
  assert.deepEqual(read().queue.map(p => p.kind), ["gpu.oom", "exited"]);
});

it("cannot revive a revoked grant from stale in-memory state", t => {
  const { start, read } = fixture(t);
  const old = start();
  old("allow", 1);
  old("studio.load", 2);
  assert.equal(start()("revoke", 3), "saved");
  assert.equal(old("next", 4), "failed");
  assert.equal(old("exit", 5), "off");
  assert.equal(read().grant, null);
  assert.deepEqual(read().queue, []);
});
