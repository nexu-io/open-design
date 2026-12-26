import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it } from "node:test";
import { startReports } from "../dist/telemetry/reporting.js";

it("counts attempts before transport across consent, offline restart, receiver rotation and withdrawal", async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "consent-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const read = () => JSON.parse(readFileSync(join(root, "health-beta.json"), "utf8")).data;
  let online = true;
  const mac = { root, version: "1.0.0-beta.3", arch: "arm64", packaged: true, platform: "darwin",
    product: "opendesign-unified", testBuild: false, translated: false, online: () => online };
  const target = { product: mac.product, channel: "beta", purpose: "stability-v2",
    host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) };
  const attempts = [];
  const send = async (receiver, packet) => {
    attempts.push([receiver.project, packet.id]);
    return new Promise(() => {});
  };
  for (const mismatch of [{ product: "other" }, { purpose: "other" }, { channel: "stable" }]) {
    assert.equal(startReports(mac, { ...target, ...mismatch }, send), undefined);
  }
  assert.equal(startReports({ ...mac, testBuild: true }, target, send), undefined);
  async function boot(status, publicKey = target.publicKey) {
    const reports = startReports(mac, { ...target, publicKey }, send);
    await t.waitFor(() => assert.equal(reports.status, status));
    return reports;
  }
  assert.equal(startReports(mac, { ...target, project: "2" }, send), undefined);
  assert.equal(startReports(mac, { ...target, host: "o2.ingest.us.sentry.io" }, send), undefined);
  assert.equal(startReports({ ...mac, version: "1.0.0" }, target, send), undefined);
  const first = await boot("off");
  first.record("gpu.oom");
  assert.deepEqual(attempts, []);
  assert.ok(await first.consent(true));
  first.record("gpu.oom");
  await t.waitFor(() => assert.equal(attempts.length, 1));
  online = false;
  first.record("studio.load");
  await first.finish(true);
  assert.ok(!read().current && read().queue.some(p => p.kind === "studio.load"));
  attempts.length = 0;
  const offline = await boot("on");
  await offline.finish(false);
  assert.equal(read().current, null);
  assert.deepEqual(attempts, []);
  online = true;
  const rotated = await boot("off", "2".repeat(32));
  assert.deepEqual(read().queue, []);
  await rotated.finish(true);
  const restored = await boot("off");
  assert.deepEqual(attempts, []);
  assert.ok(await restored.consent(true));
  restored.record("utility.oom");
  await t.waitFor(() => assert.equal(attempts.length, 1));
  restored.pause(true);
  restored.record("renderer.oom");
  assert.ok(await restored.consent(false));
  restored.pause(false);
  await restored.finish(true);
  assert.deepEqual(read().queue, []);
  await (await boot("off")).finish(true);
  assert.equal(attempts.length, 1);
});

it("skips transport if connectivity drops while the worker reserves an attempt", async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "offline-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let checks = 0;
  let attempts = 0;
  const host = { root, version: "1.0.0-beta.3", arch: "arm64", packaged: true, platform: "darwin",
    product: "opendesign-unified", testBuild: false, translated: false, online: () => false };
  const target = { product: host.product, channel: "beta", purpose: "stability-v2",
    host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) };
  const send = async () => { attempts++; return { status: 200, retryAfterMs: 0 }; };
  const first = startReports(host, target, send);
  await t.waitFor(() => assert.equal(first.status, "off"));
  assert.ok(await first.consent(true));
  first.record("gpu.oom");
  assert.ok(await first.finish(true));
  const read = () => JSON.parse(readFileSync(join(root, "health-beta.json"), "utf8")).data;
  assert.equal(read().budget.faultAttempts, 0);
  const resumed = startReports({ ...host, online: () => ++checks === 1 }, target, send);
  await t.waitFor(() => assert.equal(checks, 2));
  assert.ok(await resumed.finish(true));
  assert.equal(attempts, 0);
  assert.equal(read().budget.faultAttempts, 1);
});

function sharedProfile(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "channels-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const received = [];
  async function boot(channel, expected, online = true) {
    const product = "opendesign-unified";
    const host = { root, product, version: "1.0.0-beta.4", arch: "arm64", packaged: true, platform: "darwin",
      translated: false, testBuild: channel === "test", online: () => online };
    const reports = startReports(host, { product, channel, purpose: "stability-v2",
      host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) },
    async (receiver, packet, signal) => {
      received.push({ channel: receiver.channel, kind: packet.kind, signal });
      await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      return { status: 500, retryAfterMs: 0 };
    });
    await t.waitFor(() => assert.notEqual(reports.status, "loading"));
    assert.equal(reports.status, expected);
    return reports;
  }
  return { root, boot, received };
}

it("does not inherit a matching grant or queued data from the shared format", async t => {
  const { root, boot, received } = sharedProfile(t);
  const old = await boot("beta", "off", false);
  assert.ok(await old.consent(true));
  old.record("gpu.oom");
  assert.ok(await old.finish(true));
  for (const suffix of [".json", "-consent.json"]) {
    renameSync(join(root, "health-beta" + suffix), join(root, "health" + suffix));
  }
  assert.ok(await (await boot("beta", "off")).finish(true));
  assert.deepEqual(received, []);
});

for (const first of ["test", "beta"]) {
  it("preserves " + first + " consent and offline queue across the other channel's grant and withdrawal", async t => {
    const { boot, received } = sharedProfile(t);
    const other = first === "test" ? "beta" : "test";
    const offline = await boot(first, "off", false);
    assert.ok(await offline.consent(true));
    offline.record("gpu.oom");
    assert.ok(await offline.finish(true));
    const second = await boot(other, "off");
    assert.ok(await second.consent(true));
    second.record("gpu.oom");
    await t.waitFor(() => assert.equal(received.length, 1));
    assert.equal(received[0].channel, other);
    const revoke = second.consent(false);
    assert.ok(received[0].signal.aborted);
    assert.ok(await revoke);
    second.record("main.crashed");
    assert.ok(await second.finish(true));
    const resumed = await boot(first, "on");
    await t.waitFor(() => assert.equal(received.length, 2));
    assert.equal(received[1].channel, first);
    assert.equal(received[1].kind, "gpu.oom");
    assert.ok(await resumed.finish(true));
    assert.ok(await (await boot(other, "off")).finish(true));
    assert.equal(received.length, 2);
  });
}

it("never treats download interruptions or arbitrary event text as journal commands", async t => {
  const { boot, received } = sharedProfile(t);
  const reports = await boot("beta", "off");
  assert.ok(await reports.consent(true));
  reports.record("interrupted");
  reports.record("download.crashed?account=private");
  reports.record("renderer.oom");
  await t.waitFor(() => assert.ok(received.length || reports.status === "uncertain"));
  assert.deepEqual(received.map(item => item.kind), ["renderer.oom"]);
  assert.ok(await reports.consent(false));
  assert.ok(await reports.finish(true));
});
