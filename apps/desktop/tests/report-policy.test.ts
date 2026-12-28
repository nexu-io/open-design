import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { it } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { bundledReportSource, watchReportPolicy, reportCheckpoint } from "../dist/report-policy.js";

function key() {
  const pair = generateKeyPairSync("ed25519");
  return {
    pub: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    priv: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}
const a = key(),
  b = key(),
  c = key(),
  d = key();
const apps = "https://apps.open-design.ai/create/text-to-image",
  site = "https://open-design.ai/studio/create/text-to-image";
const source = {
  endpoint: "https://fixture.invalid/pair",
  trustAnchors: { primaryRootPublicKeyPem: a.pub, recoveryRootPublicKeyPem: b.pub },
  releaseTrustAnchors: { primaryRootPublicKeyPem: c.pub, recoveryRootPublicKeyPem: d.pub },
  builtInDefaults: {
    privilegedDocuments: [],
    reportDocuments: [apps, site],
    minBundledConfigSequence: 2,
    minBundledReleasesSequence: 2,
    defaultShellVersion: "1.0.0",
  },
};
function signed(sequence = 2, reportDocuments = [apps, site], notAfterMs = 100) {
  const validity = { sequence, notBeforeMs: 10, notAfterMs };
  return {
    signedConfig: signPolicyEnvelope(
      { ...validity, privilegedDocuments: [], reportDocuments, disableHardwareAcceleration: false },
      a.priv,
      "primary",
    ),
    signedReleases: signPolicyEnvelope(
      {
        ...validity,
        recommendedMinShellVersion: "1.0.0",
        requiredMinShellVersion: "1.0.0",
        arm64MigrationEnabled: { darwin: false, win32: false },
        revokedShellVersions: [],
      },
      c.priv,
      "primary",
    ),
  };
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "report-policy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const f = { now: 20, pair: signed(), revoked: 0, origins: undefined, calls: 0 };
  const host = {
    ...reportCheckpoint(join(root, "floor.json")),
    now: () => f.now,
    mdm: () => ({ allowedOrigins: f.origins }),
    revoke: () => f.revoked++,
    onResume(fn) {
      f.resume = fn;
      return () => {};
    },
    onChange(fn) {
      f.change = fn;
      return () => {};
    },
    async fetch(url, options) {
      f.calls++;
      assert.equal(options.redirect, "error");
      assert.equal(options.credentials, "omit");
      const response = new Response(JSON.stringify(f.pair));
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const watcher = watchReportPolicy(source, host);
  t.after(() => watcher.dispose());
  return Object.assign(f, { watcher, host, root });
}
it("does nothing without a pinned source, both roles and a built-in route", () => {
  for (const value of [
    bundledReportSource,
    { ...source, endpoint: "http://fixture.invalid" },
    { ...source, trustAnchors: undefined },
    { ...source, builtInDefaults: {} },
  ]) {
    assert.equal(watchReportPolicy(value, {}).current(), null);
  }
});
it("narrows exact signed routes, clears synchronously on changes and resume, expires at the earlier boundary", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const f = fixture(t);
  await f.watcher.refresh();
  assert.deepEqual(f.watcher.current().reportDocuments, [apps, site]);
  assert.deepEqual(f.watcher.current().privilegedDocuments, []);
  f.origins = ["https://open-design.ai"];
  f.change();
  assert.equal(f.watcher.current(), null);
  await f.watcher.refresh();
  assert.deepEqual(f.watcher.current().reportDocuments, [site]);
  f.resume();
  assert.equal(f.watcher.current(), null);
  await f.watcher.refresh();
  t.mock.timers.tick(80);
  assert.equal(f.revoked, 3);
  assert.equal(f.watcher.current(), null);
});
it("persists signed withdrawal across restart and rejects rollback", async (t) => {
  const f = fixture(t);
  await f.watcher.refresh();
  f.pair = signed(3, []);
  await f.watcher.refresh();
  assert.equal(f.revoked, 1);
  f.watcher.dispose();
  f.pair = signed();
  const next = watchReportPolicy(source, f.host);
  f.pair = signed(3);
  t.after(() => next.dispose());
  await next.refresh();
  assert.equal(next.current(), null);
  f.pair = signed(2);
  await next.refresh();
  assert.equal(next.current(), null);
  f.pair = signed(4, [apps, apps + "/preview", site + "?share"]);
  await next.refresh();
  assert.deepEqual(next.current().reportDocuments, [apps]);
});
it("fails closed on missing, altered, stale, future and unavailable pairs", async (t) => {
  const f = fixture(t);
  for (const pair of [
    null, [], 42, "pair", true, false,
    {},
    signed(1),
    { ...signed(), signedConfig: null },
    { ...signed(), signedReleases: { ...signed().signedReleases, signatureBase64: "bad" } },
  ]) {
    f.pair = pair;
    await f.watcher.refresh();
    assert.equal(f.watcher.current(), null);
  }
  f.pair = signed();
  for (f.now of [9, 100]) {
    await f.watcher.refresh();
    assert.equal(f.watcher.current(), null);
  }
  f.now = 20;
  await f.watcher.refresh();
  assert.ok(f.watcher.current());
  f.host.fetch = async () => {
    throw Error("offline");
  };
  await f.watcher.refresh();
  assert.equal(f.watcher.current(), null);
});
it("never reinstates an obsolete response after withdrawal", async (t) => {
  const f = fixture(t);
  const old = f.host.fetch;
  const response = await old(source.endpoint, { redirect: "error", credentials: "omit" });
  const pending = Promise.withResolvers();
  f.host.fetch = () => pending.promise;
  const late = f.watcher.refresh();
  f.host.fetch = old;
  f.pair = signed(3, []);
  await f.watcher.refresh();
  pending.resolve(response);
  await late;
  assert.equal(f.watcher.current(), null);
});

it("drops bad transport evidence, oversized bodies and checkpoint failures", async (t) => {
  const f = fixture(t),
    fetch = f.host.fetch;
  for (const patch of [
    { status: 302 },
    { redirected: true },
    { url: "https://elsewhere.invalid/" },
    { body: null },
    { body: new Response("x".repeat(1048577)).body },
  ]) {
    f.host.fetch = fetch;
    await f.watcher.refresh();
    assert.ok(f.watcher.current());
    f.host.fetch = async (...args) =>
      Object.assign(
        Object.create(null),
        {
          status: 200,
          redirected: false,
          url: source.endpoint,
          body: (await fetch(...args)).body,
        },
        patch,
      );
    await f.watcher.refresh();
    assert.equal(f.watcher.current(), null);
  }
  f.host.fetch = fetch;
  f.pair = signed(3);
  f.host.save = () => {
    throw Error("disk full");
  };
  await f.watcher.refresh();
  assert.equal(f.watcher.current(), null);
});
it("aborts a stalled poll, clears the active grant and stops on disposal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const f = fixture(t);
  await f.watcher.refresh();
  let signal;
  const stalled = Promise.withResolvers();
  f.host.fetch = async (_, options) => {
    signal = options.signal;
    return stalled.promise;
  };
  const pending = f.watcher.refresh();
  t.mock.timers.tick(10000);
  assert.ok(signal.aborted);
  assert.equal(f.watcher.current(), null);
  stalled.reject(Error("aborted"));
  await pending;
  f.watcher.dispose();
  signal = undefined;
  t.mock.timers.tick(60000);
  assert.equal(signal, undefined);
});

it("admits exactly 18 destinations per mount, caps signed lists at 36 and excludes home", async t => {
  const { JOB_REPORT_DOCUMENTS } = await import("@open-design/bridge-contract");
  const expected = [];
  for (const base of ["https://open-design.ai/studio", "https://apps.open-design.ai"]) {
    for (const scene of ["text-to-image", "image-edit", "remove-background", "image-blend", "relight"])
      expected.push(base + "/create/" + scene, base + "/design/" + scene);
    for (const scene of ["text-to-video", "image-to-video", "video-camera-control", "video-multi-shot"])
      expected.push(base + "/create/" + scene, base + "/cinema/" + scene);
  }
  assert.equal(JOB_REPORT_DOCUMENTS.length, 36);
  assert.deepEqual(new Set(JOB_REPORT_DOCUMENTS), new Set(expected));
  const f = fixture(t);
  f.watcher.dispose();
  const base = "https://open-design.ai/studio/";
  const denied = ["", "media", "assets", "sound", "editor/x", "project/x", "design/text-to-video",
    "cinema/image-edit", "create/image-edit/extra", "create/image-edit?x"].map(path => base + path);
  f.pair = signed(3, expected);
  const watcher = watchReportPolicy({
    ...source, builtInDefaults: { ...source.builtInDefaults, reportDocuments: [...expected, ...denied] },
  }, f.host);
  t.after(() => watcher.dispose());
  await watcher.ready;
  assert.deepEqual(watcher.current().reportDocuments, expected);
  assert.deepEqual(watcher.current().privilegedDocuments, []);
  f.pair = signed(4, [...expected, site]);
  await watcher.refresh();
  assert.equal(watcher.current(), null);
  f.pair = signed(5, [site, ...denied]);
  await watcher.refresh();
  assert.deepEqual(watcher.current().reportDocuments, [site]);
});

it("rejects signed pairs beyond the core 14-day TTL before scheduling an overflowing timer", async t => {
  const f = fixture(t);
  await f.watcher.ready;
  assert.ok(f.watcher.current());
  f.pair = signed(3, [apps], f.now + 2 ** 31);
  await f.watcher.refresh();
  assert.equal(f.watcher.current(), null);
  assert.equal(f.host.load().config, 2);
});

it("loads only independent job pins and limits the public mount to explicitly approved builds", async t => {
  const { reportSourceFromPins } = await import("../dist/job-source.js");
  const { source: updater } = await import("../dist/update-source.js");
  const pins = {
    config: source.trustAnchors, releases: source.releaseTrustAnchors, allowPublicStudio: false,
    minBundledConfigSequence: 2, minBundledReleasesSequence: 2,
  };
  const version = "1.0.0-beta.5";
  assert.equal(bundledReportSource, null);
  assert.equal(reportSourceFromPins(pins, "1.0.0-beta.999"), null);
  assert.equal(reportSourceFromPins(pins, "1.0.0-beta.1000"), null);
  for (const patch of [
    { endpoint: source.endpoint }, { config: undefined }, { minBundledConfigSequence: 0 },
    ...[a.priv, b.pub.trim(), c.pub, d.pub, "pending", updater.publicKeyPem].map(primaryRootPublicKeyPem =>
      ({ config: { ...pins.config, primaryRootPublicKeyPem } })),
  ]) assert.equal(reportSourceFromPins({ ...pins, ...patch }, version), null);
  const f = fixture(t);
  f.watcher.dispose();
  for (const allowPublicStudio of [false, true]) {
    const bundle = reportSourceFromPins({ ...pins, allowPublicStudio }, version);
    assert.equal(bundle.endpoint, "https://desktop-updates.open-design.ai/jobs/v1/policy.json");
    assert.equal(bundle.builtInDefaults.defaultShellVersion, version);
    assert.equal(bundle.builtInDefaults.reportDocuments.length, allowPublicStudio ? 36 : 18);
    const watcher = watchReportPolicy(bundle, f.host);
    t.after(() => watcher.dispose());
    assert.equal(watcher.pending, watcher.ready);
    await watcher.ready;
    assert.equal(watcher.pending, undefined);
    assert.deepEqual(watcher.current().reportDocuments, allowPublicStudio ? [apps, site] : [apps]);
    watcher.dispose();
  }
});

it("cannot replay an old grant after a withdrawal checkpoint fails to commit and the process restarts", async t => {
  const f = fixture(t);
  await f.watcher.ready;
  assert.ok(f.watcher.current());
  f.pair = signed(3, []);
  let failed = false;
  f.host.save = value => {
    assert.equal(value.config, 3);
    failed = true;
    throw Error("disk full");
  };
  await f.watcher.refresh();
  assert.ok(failed);
  assert.equal(f.watcher.current(), null);
  f.watcher.dispose();
  f.pair = signed(2);
  const restarted = watchReportPolicy(source, { ...f.host, ...reportCheckpoint(join(f.root, "floor.json")) });
  t.after(() => restarted.dispose());
  await restarted.ready;
  assert.equal(restarted.current(), null);
});

it("denies unchanged grants on unwritable storage and restores the floor on clean cancellation", async t => {
  const f = fixture(t);
  await f.watcher.ready;
  const floor = f.host.load(), calls = f.calls;
  const begin = f.host.begin;
  f.host.begin = () => { throw Error("read only"); };
  await f.watcher.refresh();
  assert.equal(f.watcher.current(), null);
  assert.equal(f.calls, calls);
  f.host.begin = begin;
  await f.watcher.refresh();
  assert.ok(f.watcher.current());
  const response = Promise.withResolvers();
  f.host.fetch = () => response.promise;
  const pending = f.watcher.refresh();
  assert.throws(() => f.host.load(), /Incomplete/);
  f.watcher.dispose();
  assert.deepEqual(reportCheckpoint(join(f.root, "floor.json")).load(), floor);
  response.reject(Error("cancelled"));
  await pending;
});
