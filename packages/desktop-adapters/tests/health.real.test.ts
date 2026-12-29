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
  const host = { root, channel: "beta", version: "1.0.0-beta.2", arch: "x64", chip: "arm64", target: "a".repeat(64) };
  const file = join(root, "health-beta.json");
  const read = () => JSON.parse(readFileSync(file, "utf8")).data;
  const start = (overrides = {}) => createJournal({ ...host, ...overrides });
  return { root, host, file, read, start };
}

it("does no work without both an approved Mac destination and explicit consent", t => {
  const { root, host, start } = fixture(t);
  const mac = { ...host, product: "opendesign-unified", testBuild: false, online: () => true, packaged: true, platform: "darwin", translated: true };
  const destination = { product: mac.product, channel: "beta", purpose: "stability-v2", host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) };
  assert.equal(TelemetryGate.desktop(root, true, host.version, true, mac.product, mac.online), undefined);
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
  run("open", 1);
  run("shown", 1);
  run("loaded", 1);
  const launch = run("next", 2).send;
  assert.equal(launch.kind, "success");
  run({ id: launch.id, status: 200, retryAfterMs: 0 }, 2);
  const init = run("next", 2).send;
  const session = JSON.parse(envelope(init).split("\n")[2]);
  assert.equal(session.init, true);
  assert.equal(session.attrs.environment, "beta-arm64");
  assert.deepEqual(read().queue, []);
  run("gpu.oom", 3);
  run("gpu.oom", 4);
  const resumed = start({ version: "1.0.0-beta.3" });
  assert.equal(resumed("open", 5), "on");
  assert.deepEqual(read().queue.map(p => p.kind), ["gpu.oom", "abnormal"]);
  const previous = read().queue[1].session;
  assert.equal(previous.errors, 2);
  assert.equal(previous.sid, session.sid);
  assert.equal(previous.version, "1.0.0-beta.2");
  resumed("loaded", 5);
  resumed("shown", 5);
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
  run("open", 1);
  run("update.prepare", 3);
  const { send } = run("next", 4);
  assert.equal(read().budget.requests, 1);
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
  for (let now = 2; now < 25; now++) start()("open", now);
  assert.equal(read().queue.length, 20);
  start()("open", 86_400_024);
  assert.deepEqual(read().queue, []);
});

for (const block of [["health-beta"], ["health-beta-consent"], ["health-beta", "health-beta-consent"]]) {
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
    assert.deepEqual(read().queue, []);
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
  reports.record("studio.load");
  await t.waitFor(() => assert.equal(calls.length, 1));
  reports.record("update.install");
  const revoked = reports.consent(false);
  assert.ok(calls[0].signal.aborted);
  assert.equal(await revoked, true);
  assert.deepEqual(read().queue, []);
  assert.equal(await reports.consent(true), true);
  reports.record("utility.oom");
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
  const finished = reports.finish(true);
  assert.ok(calls[3].signal.aborted);
  assert.ok(await finished);
  assert.deepEqual(read().queue.map(p => p.kind), ["gpu.oom"]);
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

it("settles only successful launches, keeps the first crash and emits stable structured outcomes", t => {
  const { start, read } = fixture(t);
  const run = start();
  run("allow", 1);
  for (const fact of ["shown", "loaded", "window-crash", "exit"]) run(fact, 2);
  assert.deepEqual(read().queue, []);
  run("open", 3);
  run("shown", 4);
  assert.deepEqual(read().queue, []);
  for (const fact of ["loaded", "shown", "loaded", "window-crash", "window-crash", "exit"]) run(fact, 5);
  const { queue } = read();
  assert.deepEqual(queue.map(p => p.kind), ["success", "init", "crashed"]);
  for (const [packet, body] of [[queue[0], "desktop_launch_finished"], [queue[2], "desktop_session_ended"]]) {
    const wire = envelope(packet, "test");
    assert.equal(wire, envelope({ ...packet, attempt: 2 }, "test"));
    assert.doesNotMatch(wire, /grant|target|file:|Bearer|draft|https:|\.map|\.dmp/);
    const lines = wire.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(lines.at(-2).type, "log");
    const { items, ...settings } = lines.at(-1);
    assert.deepEqual(settings, { version: 2, ingest_settings: { infer_ip: "never" } });
    const [item] = items;
    assert.equal(item.body, body);
    assert.equal(item.attributes.outcome.value, packet.kind);
    assert.equal(item.attributes.session_id.value, queue[0].session.sid);
    assert.equal(item.attributes.event_id.value, packet.id);
    assert.equal(item.attributes.release_channel.value, "test");
  }
});

it("recovers incomplete launches once and excludes clean pre-load cancellation", t => {
  const { start, read } = fixture(t);
  start()("allow", 1);
  const interrupted = start();
  interrupted("open", 2);
  interrupted("shown", 3);
  const cancelled = start({ version: "1.0.0-beta.3" });
  cancelled("open", 4);
  cancelled("exit", 5);
  const failed = start();
  failed("open", 6);
  failed("failed", 7);
  failed("loaded", 8);
  failed("shown", 9);
  failed("exit", 10);
  assert.deepEqual(read().queue.map(p => p.kind), ["failure", "failure"]);
  assert.equal(read().queue[0].session.version, "1.0.0-beta.2");
  assert.notEqual(read().queue[0].session.sid, read().queue[1].session.sid);
});

it("bounds a repeated error storm and independent session results across restart and clock rollback", t => {
  const { start, read } = fixture(t);
  const day = 86_400_000;
  let now = 2 * day;
  const faults = new Set();
  let errorCalls = 0;
  let resultItems = 0;
  function receive(packet) {
    const lines = envelope(packet, "beta").trim().split("\n").map(line => JSON.parse(line));
    for (let i = 1; i < lines.length; i += 2) {
      const body = lines[i + 1];
      const type = lines[i].type;
      if (type === "event") {
        errorCalls++;
        faults.add(body.fingerprint.join(":"));
      } else resultItems++;
      const tags = type === "log" ? Object.fromEntries(Object.entries(body.items[0].attributes)
        .map(([name, attr]) => [name, attr.value])) : type === "event" ? body.tags : body.attrs;
      assert.equal(tags.product_domain, "design");
      assert.equal(tags.surface, "desktop");
      assert.equal(tags.version, packet.session.version);
      assert.equal(tags.channel, "beta");
    }
  }
  function drain(run) {
    for (;;) {
      const next = run("next", now);
      if (next.wait) {
        assert.ok(next.wait <= 60_000);
        now += next.wait;
        continue;
      }
      if (!next.send) break;
      receive(next.send);
      run({ id: next.send.id, status: 200, retryAfterMs: 0 }, now);
    }
  }
  start()("allow", now);
  const codes = ["renderer.oom", "renderer.launch", "gpu.oom", "gpu.launch", "utility.oom",
    "utility.launch", "studio.load", "renderer.crashed", "utility.crashed", "main.crashed"];
  for (let pass = 0; pass < 2; pass++) {
    const repeated = start();
    repeated("open", now);
    for (let n = 0; n < 1000; n++) repeated("gpu.crashed", now);
    drain(repeated);
    assert.equal(errorCalls, pass ? 15 : 1);
    repeated("exit", now);
    // The closed vocabulary has fewer than 200 codes. Use 20 builds x 10
    // distinct codes for 200 valid version/code fingerprints per pass.
    for (let version = 1; version <= 20; version++) {
      const run = start({ version: "1.1.0-beta." + version });
      run("open", now);
      run("shown", now);
      run("loaded", now);
      for (const code of codes) run(code, now);
      run("exit", now);
      drain(run);
    }
    assert.equal(errorCalls, 15);
    assert.equal(faults.size, 15);
    assert.equal(resultItems, 40);
    assert.deepEqual(read().queue, []);
  }
  const reset = start();
  reset("revoke", now);
  reset("allow", now - day);
  const rolled = start({ version: "1.2.0-beta.3" });
  rolled("open", now - day);
  for (const fact of ["loaded", "shown", "gpu.oom", "main.crashed"]) rolled(fact, now - day);
  assert.deepEqual(read().queue, []);
  assert.equal(rolled("next", now), "on");
  assert.equal(read().budget.day, 2);
  const tomorrow = start();
  tomorrow("open", now + day);
  assert.deepEqual(read().queue, []);
  tomorrow("gpu.crashed", now + day);
  assert.equal(tomorrow("next", now + day).send.kind, "gpu.crashed");
});

it("charges retries to the error cap and does not resurrect overflow after midnight", t => {
  const { start, read } = fixture(t);
  const run = start();
  let now = 1;
  run("allow", now);
  for (const code of ["renderer.oom", "gpu.oom", "utility.oom", "studio.load", "renderer.launch", "gpu.launch"]) {
    run(code, now);
  }
  for (let n = 0; n < 15; n++) {
    const { send } = run("next", now);
    assert.ok(send);
    run({ id: send.id, status: 503, retryAfterMs: 0 }, now);
    now += 10_000;
  }
  assert.deepEqual(read().queue, []);
  assert.equal(start()("open", 86_400_001), "on");
  assert.deepEqual(read().queue, []);
});

it("retains a multi-day server veto across restart, re-consent and clock rollback", t => {
  const { start } = fixture(t);
  const day = 86_400_000;
  const run = start();
  run("allow", day);
  run("gpu.oom", day);
  const { send } = run("next", day);
  run({ id: send.id, status: 429, retryAfterMs: 2 * day }, day);
  run("revoke", day);
  const reopened = start();
  reopened("allow", 1);
  reopened("studio.load", 1);
  assert.deepEqual(reopened("next", 1), { wait: 3 * day - 1 });
  const resumed = start();
  resumed("open", 3 * day - 1);
  resumed("utility.oom", 3 * day - 1);
  assert.deepEqual(resumed("next", 3 * day - 1), { wait: 1 });
  assert.equal(resumed("next", 3 * day).send.kind, "utility.oom");
});

for (const launched of [false, true]) {
  it("keeps independent faults after " + (launched ? "a window crash" : "launch failure") + " without reopening the outcome", t => {
    const { start, read } = fixture(t);
    const run = start();
    run("allow", 1);
    run("open", 2);
    const sid = read().current.sid;
    for (const fact of launched ? ["loaded", "shown", "window-crash"] : ["failed"]) run(fact, 3);
    assert.equal(read().current, null);
    for (const fact of ["renderer.oom", "shown", "loaded", "gpu.oom", "main.crashed", "exit"]) run(fact, 4);
    start()("open", 5);
    const { queue } = read();
    assert.deepEqual(queue.map(p => p.kind), [
      ...launched ? ["success", "init", "crashed"] : ["failure"], "renderer.oom", "gpu.oom", "main.crashed",
    ]);
    assert.ok(queue.every(p => p.session.sid === sid));
  });
}

it("keeps an uncontended journal writable after a scheduling pause but rejects a held lock", t => {
  const { start, read, root } = fixture(t);
  start()("allow", 1);
  // Simulate descheduling between lock clock samples without delaying the test.
  let elapsed = 0;
  const clock = t.mock.method(performance, "now", () => elapsed += 210);
  const run = start();
  assert.equal(run("open", 2), "on");
  run("gpu.oom", 3);
  assert.equal(run("next", 4).send.kind, "gpu.oom");
  clock.mock.restore();
  using lock = new DatabaseSync(join(root, ".health-beta.json.od-lock.sqlite"));
  lock.exec("BEGIN EXCLUSIVE");
  assert.throws(() => run("renderer.oom", 5), /Storage lock busy/);
  assert.deepEqual(read().queue.map(p => p.kind), ["gpu.oom"]);
});
