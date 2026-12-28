import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { ingestHost, projectId } from "../dist/telemetry/destination.js";
import { createJournal } from "../dist/telemetry/journal.js";
import { startReports } from "../dist/telemetry/reporting.js";
import { envelope } from "../dist/telemetry/sentry.js";

const old = "1.0.0-beta.4";
const next = "1.0.0-beta.5";
const product = "opendesign-unified";
const destination = { channel: "beta", product, host: ingestHost, project: projectId, purpose: "stability-v2",
  publicKey: "0".repeat(32), hourlyLimit: 10 };

function fixture(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "health-update-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const host = { root, platform: "win32", arch: "x64", version: old, translated: false,
    packaged: true, product, testBuild: false, online: () => true };
  const journal = (version = old) => createJournal({ root, version, platform: "win32", arch: "x64",
    chip: "x64", channel: "beta", target: "a".repeat(64), hourlyLimit: 10 });
  const read = () => JSON.parse(readFileSync(join(root, "health-beta.json"), "utf8")).data;
  return { host, journal, read };
}

it("sends only opted-in Windows x64 facts to a local receiver and forgets a revoked handoff", async t => {
  const { host, read } = fixture(t);
  const received = [];
  const send = async (receiver, packet) => {
    received.push(envelope(packet, receiver.channel));
    return { status: 200, retryAfterMs: 0 };
  };
  assert.equal(startReports(host, undefined, send), undefined);
  for (const invalid of [{ arch: "arm64" }, { platform: "linux" }, { packaged: false }, { version: "1.0.0-alpha.0" }]) {
    assert.equal(startReports({ ...host, ...invalid }, destination, send), undefined);
  }
  const reports = startReports(host, destination, send);
  await t.waitFor(() => assert.equal(reports.status, "off"));
  assert.deepEqual(readdirSync(host.root), []);
  reports.update("handoff", next);
  assert.ok(await reports.consent(true));
  reports.update("upgrade-success", next);
  reports.update("download-success", "invalid");
  reports.update("revoke", next);
  reports.record("renderer.crashed");
  reports.update("download-success", next);
  reports.update("download-success", next);
  await t.waitFor(() => assert.equal(received.length, 2));
  const event = JSON.parse(received[0].split("\n")[2]);
  assert.equal(event.release, "od-win@" + old);
  assert.equal(event.tags.platform, "win32");
  assert.equal(event.dist, "x64");
  const [item] = JSON.parse(received[1].split("\n")[2]).items;
  assert.equal(item.body, "desktop_download_finished");
  assert.deepEqual(Object.keys(item.attributes).sort(), ["arch", "channel", "current_version", "event_id", "outcome",
    "platform", "product_domain", "release_channel", "session_id", "started_at", "surface", "target_version", "version"]);
  assert.equal(item.attributes.outcome.value, "success");
  assert.equal(item.attributes.platform.value, "win32");
  assert.equal(item.attributes.target_version.value, next);
  reports.pause(true);
  reports.update("handoff", next);
  await t.waitFor(() => assert.equal(read().handoff.next, next));
  assert.equal(read().budget.resultItems, 1);
  assert.ok(await reports.consent(false));
  assert.ok(await reports.finish(true));
  assert.equal(read().handoff, undefined);
  assert.deepEqual(read().queue, []);
  assert.equal(received.length, 2);
});

for (const [running, result] of [[next, "success"], [old, "failure"], ["1.0.0-beta.6", "different"]]) {
  it("settles a handoff only on the first restart, running " + running, t => {
    const { journal, read } = fixture(t);
    const first = journal();
    first("allow", 1);
    first({ update: "handoff", version: next }, 2);
    first("exit", 3);
    assert.deepEqual(read().queue, []);
    const resumed = journal(running);
    resumed("open", 4);
    resumed("exit", 5);
    journal(next)("open", 6);
    const { queue, handoff } = read();
    assert.equal(handoff, undefined);
    assert.deepEqual(queue.map(p => p.kind), ["upgrade-" + result]);
    const [item] = JSON.parse(envelope(queue[0]).split("\n")[2]).items;
    assert.equal(item.body, "desktop_upgrade_finished");
    assert.equal(item.attributes.outcome.value, result);
    assert.equal(item.attributes.current_version.value, running);
    assert.equal(item.attributes.target_version.value, next);
  });
}

it("charges update outcomes, retries and two-item session ends to the same rolling allowance", t => {
  const { journal, read } = fixture(t);
  const run = journal();
  const day = 86_400_000;
  const now = day - 1000;
  run("allow", now);
  run("open", now);
  for (const update of ["download-cancelled", "download-offline", "download-failure", "upgrade-later", "upgrade-offline", "upgrade-cancelled"]) {
    run({ update, version: next }, now);
    run({ update, version: next }, now);
  }
  run("shown", now);
  run("loaded", now);
  run("exit", now);
  assert.equal(read().budget.resultItems, 10);
  assert.equal(read().budget.faultAttempts, 0);
  const failed = run("next", now).send;
  run({ id: failed.id, status: 503, retryAfterMs: 0 }, now);
  for (let i = 0; i < 8; i++) {
    const { send } = run("next", day);
    if (!i) assert.equal(send.id, failed.id);
    run({ id: send.id, status: 200, retryAfterMs: 0 }, day);
  }
  const restored = journal();
  restored("open", day);
  assert.deepEqual(restored("next", day), { wait: 3_599_000 });
  assert.equal(restored("next", now + 3_600_000).send.kind, "exited");
  assert.equal(read().hourly.length, 10);
  restored("revoke", day + 3_599_001);
  restored("allow", day + 3_599_001);
  restored("gpu.oom", day + 3_599_001);
  assert.deepEqual(restored("next", day + 3_599_001), { wait: 999 });
});

it("does not replay a lost connection or offline crash on reconnect or restart", async t => {
  const { host, read } = fixture(t);
  const received = [];
  let online = true;
  const start = () => startReports({ ...host, online: () => online }, { ...destination, discardOffline: true },
    async (_, packet) => {
      received.push(packet.kind);
      return { status: 0, retryAfterMs: 0 };
    });
  const reports = start();
  await t.waitFor(() => assert.equal(reports.status, "off"));
  assert.ok(await reports.consent(true));
  reports.record("gpu.oom");
  await t.waitFor(() => assert.ok(received.length === 1 && !read().queue.length));
  online = false;
  reports.record("renderer.crashed");
  reports.update("handoff", next);
  assert.ok(await reports.finish(false));
  assert.deepEqual(read().queue, []);
  online = true;
  const restarted = start();
  await t.waitFor(() => assert.equal(restarted.status, "on"));
  assert.ok(await restarted.finish(true));
  assert.deepEqual(received, ["gpu.oom"]);
  assert.deepEqual(read().queue, []);
});

it("keeps clean exit and interrupted Windows sessions separate across process restarts", t => {
  const { journal, read } = fixture(t);
  let now = 1;
  journal()("allow", now);
  for (const stop of ["exit", "interrupted", undefined]) {
    const run = journal();
    for (const fact of ["open", "loaded", "shown"]) run(fact, ++now);
    if (stop) run(stop, ++now);
  }
  journal(next)("open", ++now);
  const sessions = read().queue.filter(p => ["exited", "abnormal"].includes(p.kind));
  assert.deepEqual(sessions.map(p => p.kind), ["exited", "abnormal", "abnormal"]);
  for (const packet of sessions) {
    const lines = envelope(packet).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(lines[2].attrs.release, "od-win@" + old);
    assert.equal(lines[4].items[0].attributes.platform.value, "win32");
  }
});
