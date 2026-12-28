// Run after the build. The standalone release glob also runs in a dependency-free draft job.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { approve, operate, matchesRoot, test as binding } from "./next-host.mjs";
import { canonicalizeJson, admitUpdateV2 } from "../../packages/desktop-core/dist/index.js";
import { stageUpdateV2, checkUpdateV2, signUpdateFeedV2 } from "../../packages/desktop-adapters/dist/index.js";
import { sync } from "./next-sync.mjs";
import { digest, roots } from "./next-store.mjs";
import { plan } from "./beta.mjs";
import { feedFixture } from "../../apps/desktop/tests/feed-fixture.mjs";

const v = n => "1.0.0-beta." + n;
const tag = n => "desktop-next-v" + v(n);
const time = 1800000000000;
const testConfig = { channel: "test", bucket: "fake-test", prefix: "next/", publicRoot: roots.test };
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "next-sync-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const objects = new Map();
  const writes = [];
  const store = {
    get(key) { return objects.get(key) ?? null; },
    put(key, bytes, etag, cache) {
      assert.ok(key.startsWith("next/"));
      assert.equal(etag, objects.get(key)?.etag ?? null, "stale ETag");
      writes.push(key);
      objects.set(key, { bytes, cache, etag: '"' + writes.length + '"' });
      if (writes.length === store.interrupt) throw Error("lost acknowledgement");
    },
    async publicDigest(key, size, cache) {
      const item = objects.get(key);
      assert.equal(item.cache, cache);
      assert.equal(item.bytes.length, size);
      if (key === store.stale || store.failOnce) {
        store.failOnce = false;
        return "wrong";
      }
      return digest(item.bytes);
    },
  };
  const ctx = {
    channel: "test", bucket: "fake-test", store, now: () => time, backoff: [0], githubLatest: () => "unchanged",
    publicKeyPem: publicKey.export({ format: "pem", type: "spki" }).toString(),
    sign(feed) { return signUpdateFeedV2(feed, privateKey.export({ format: "pem", type: "pkcs8" }).toString()); },
    candidate(name, run) {
      const version = name.slice("desktop-next-v".length);
      const platforms = ["apple", "windows"];
      const files = Object.fromEntries(plan({ version, platforms }).files.map(f => [f.name, Buffer.from(f.name)]));
      files.SHA256SUMS = Buffer.from(Object.entries(files).map(([name, data]) => digest(data) + "  " + name + "\n").join(""));
      const updates = {};
      for (const name of Object.keys(files).filter(n => n.endsWith(".dmg"))) {
        const zip = name.replace(/\.dmg$/, ".zip");
        files[zip] = Buffer.from(zip);
        updates[zip] = { dmg: digest(files[name]), zip: digest(files[zip]) };
      }
      const job = (name, step) => ({ name, conclusion: "success", steps: [{ name: step, conclusion: "success" }] });
      const jobs = [
        job("assemble", "Verify the entire signed matrix and attach SHA256SUMS"),
        job("publish", "Recheck reviewed draft bytes and publish only as a prerelease"),
        ...(version === v(5) ? [job("public-check", "Require proofs and all public installer checks")] : []),
        job("sign-windows", "Verify actual installation and uninstall"),
        ...["darwin-arm64", "darwin-x64"].map(target => job("sign-apple (" + target + ")", "Developer ID, notarization and Gatekeeper")),
      ];
      return { version, run, platforms, files, jobs, updates, verified: true, commit: "a".repeat(40),
        baseline: version === v(3) ? "none" : v(3) };
    },
  };
  const host = { test: { ...testConfig }, beta: { bucket: "fake-beta" }, connect: () => ctx };
  const call = args => sync(args, host);
  const preview = args => call([...args, "--dry-run"]);
  const write = async args => {
    const count = writes.length;
    const { sha256 } = await preview(args);
    assert.equal(writes.length, count);
    return call([...args, "--sha256", sha256, "--approval", "fixture"]);
  };
  const prepare = async (n = 3, mac = 100, win = 100, recovery = "") => {
    const out = join(dir, String(n) + recovery);
    const args = ["plan", "--channel", "test", "--tag", tag(n), "--candidate-run", "123",
      "--baseline", n === 3 ? "none" : v(3), "--mac", String(mac), "--windows", String(win), "--out", out];
    if (recovery) args.push("--recover");
    const dry = await preview(args);
    assert.equal(existsSync(out), false);
    const { sha256 } = await call(args);
    assert.equal(dry.sha256, sha256);
    await assert.rejects(call(args), /EEXIST/);
    const apply = ["apply", "--plan", out, "--sha256", sha256, "--approval", "fixture"];
    await preview(apply);
    return apply;
  };
  const live = () => JSON.parse(objects.get("next/feed-v2.json").bytes).payload;
  const args = (action, seq, ...rest) => [action, "--channel", "test", "--sequence", String(seq), ...rest];
  const signPreview = preview => approve(preview, digest(canonicalizeJson(preview)),
    privateKey.export({ format: "pem", type: "pkcs8" }).toString(), ctx.publicKeyPem);
  return { objects, writes, store, ctx, call, preview, write, prepare, live, args, host, signPreview, dir };
}

it("requires full bootstrap, keeps the full pointer staged, then promotes manually and renews", async t => {
  const { call, prepare, objects, live, write, args, preview, store } = setup(t);
  await assert.rejects(prepare(3, 10), /baseline/);
  const apply = await prepare();
  store.failOnce = true;
  await call(apply);
  await assert.rejects(call(apply), /higher|changed|baseline/);
  const old = objects.get("next/latest.json");
  await call(await prepare(4, 10, 0));
  assert.equal(objects.get("next/latest.json"), old);
  assert.equal(live().darwin.percentage, 10);
  assert.equal(live().win32.percentage, 0);
  const promote = (mac, windows) => args("promote", 2, "--tag", tag(4), "--mac", mac, "--windows", windows);
  for (const p of ["", "-1", "01", "101", "0", "10.5"]) await assert.rejects(preview(promote(p, "100")));
  await write(promote("100", "100"));
  assert.notEqual(objects.get("next/latest.json"), old);
  await assert.rejects(write(promote("100", "100")), /sequence/);
  await assert.rejects(write(args("renew", 3, "--hours", "337")), /integer/);
  await write(args("renew", 3, "--hours", "24"));
  assert.equal(live().notAfterMs, time + 86400000);
  assert.equal((await preview(args("verify", 4))).verified, true);
  assert.equal((await call(args("verify", 4))).verified, true);
});

it("refuses disabled, unreachable and partial floors and never clears one implicitly", async t => {
  const { call, prepare, write, ctx, args, live } = setup(t);
  const floor = (seq, min) => args("floor", seq, "--min-version", min);
  await assert.rejects(write(floor(1, v(2))), /disabled/);
  await call(await prepare());
  ctx.floorEnabled = true;
  await assert.rejects(write(floor(1, v(4))), /target/);
  await write(floor(1, v(2)));
  assert.equal(live().win32.minVersion, v(2));
  await assert.rejects(prepare(4, 10, 0), /floor/);
  await write(floor(2, "clear"));
  assert.equal(live().darwin.minVersion, null);
  await call(await prepare(4, 10, 0));
  await assert.rejects(write(floor(4, v(3))), /full/);
});

it("pauses without the bad package and restores a verified baseline without losing revocations", async t => {
  const { call, prepare, write, objects, args, live } = setup(t);
  await call(await prepare());
  await call(await prepare(4, 10, 0));
  const before = live();
  const rollback = seq => args("rollback", seq, "--from-version", v(3), "--rollback-to", v(3));
  await assert.rejects(write(rollback(2)), /Pause/);
  objects.delete("next/" + v(4) + "/" + before.darwin.targets[0].filename);
  await write(args("pause", 2, "--os", "mac", "--bad-version", v(4)));
  assert.deepEqual(live().win32, before.win32);
  assert.equal(live().darwin.paused, true);
  const pin = objects.get("next/" + v(3) + "/full.json");
  const bytes = pin.bytes;
  pin.bytes = Buffer.from("{}");
  await assert.rejects(write(rollback(3)));
  pin.bytes = bytes;
  await write(rollback(3));
  assert.deepEqual(live().darwin.revoked, [v(4)]);
  assert.equal(live().darwin.targets[0].version, v(3));
  await assert.rejects(prepare(4), /higher/);
  await call(await prepare(5));
  assert.equal(live().sequence, 5);
});

it("recovers a lost PUT response at every boundary, including a committed feed", async t => {
  const reference = setup(t);
  await reference.call(await reference.prepare());
  for (let n = 1; n <= reference.writes.length; n++) {
    const { store, call, prepare, writes, args } = setup(t);
    const apply = await prepare();
    store.interrupt = n;
    await assert.rejects(call(apply), /lost acknowledgement/);
    if (n < reference.writes.length) await call(apply);
    await call(args("verify", 1));
    assert.deepEqual(writes, reference.writes);
  }
});

it("pins candidate bytes, source, channel, approval and ETags before replacing pointers", async t => {
  const { host, ctx, store, call, prepare, writes, objects, args, preview } = setup(t);
  const apply = await prepare();
  await assert.rejects(call(apply.slice(0, -2)), /Approval/);
  await assert.rejects(call([...apply, "--sha256", "bad"]), /Duplicate/);
  const candidate = ctx.candidate;
  ctx.candidate = (...args) => ({ ...candidate(...args), commit: "b".repeat(40) });
  await assert.rejects(call(apply), /changed/);
  ctx.candidate = candidate;
  host.test.publicRoot = roots.beta;
  await assert.rejects(call(apply), /prefix/);
  host.test.publicRoot = roots.test;
  host.beta.bucket = host.test.bucket;
  await assert.rejects(call(apply), /Separate/);
  host.beta.bucket = "fake-beta";
  assert.equal(writes.length, 0);
  await call(apply);
  const renew = args("renew", 1, "--hours", "336");
  const { sha256 } = await preview(renew);
  objects.get("next/feed-v2.json").etag = "changed";
  await assert.rejects(call([...renew, "--sha256", sha256, "--approval", "fixture"]), /Approval/);
  store.stale = "next/feed-v2.json";
  await assert.rejects(preview(renew), /Public digest/);
  store.stale = undefined;
  const put = store.put;
  store.put = (key, ...rest) => {
    if (key === "next/rollout.json") objects.get(key).etag = "race";
    put(key, ...rest);
  };
  const next = await preview(renew);
  await assert.rejects(call([...renew, "--sha256", next.sha256, "--approval", "fixture"]), /stale ETag/);
});

it("fails closed on wrong credentials, missing evidence, bad checksums and substituted signatures", async t => {
  const { ctx, prepare, writes, call } = setup(t);
  ctx.channel = "beta";
  await assert.rejects(prepare(), /credential/);
  ctx.channel = "test";
  const candidate = ctx.candidate;
  for (const change of [{ jobs: [] }, { verified: false }, { run: 9 }, { baseline: v(2) }]) {
    ctx.candidate = (...args) => ({ ...candidate(...args), ...change });
    await assert.rejects(prepare(), /evidence/);
  }
  ctx.candidate = (...args) => {
    const data = candidate(...args);
    data.files.SHA256SUMS = Buffer.of(0);
    return data;
  };
  await assert.rejects(prepare(), /checksums/);
  ctx.candidate = (...args) => ({ ...candidate(...args), updates: {} });
  await assert.rejects(prepare(), /DMG to ZIP/);
  ctx.candidate = candidate;
  const apply = await prepare();
  const sign = ctx.sign;
  ctx.sign = feed => sign({ ...feed, sequence: 11 });
  await assert.rejects(call(apply), /Signer/);
  assert.equal(writes.length, 0);
  ctx.now = () => time + 3600000;
  await assert.rejects(call(apply), /Expired/);
});

it("never switches on origin corruption, conflicting immutable bytes or stale public GET", async t => {
  const { prepare, call, objects, store, writes } = setup(t);
  const apply = await prepare();
  const path = "next/" + v(3) + "/OpenDesign-" + v(3) + "-darwin-arm64.dmg";
  objects.set(path, { bytes: Buffer.of(0), etag: "preexisting" });
  await assert.rejects(call(apply), /Immutable/);
  assert.equal(writes.length, 0);
  objects.delete(path);
  const put = store.put;
  store.put = (...args) => {
    put(...args);
    objects.get(path).bytes = Buffer.of(0);
  };
  await assert.rejects(call(apply), /Origin readback/);
  store.put = put;
  objects.delete(path);
  store.stale = path;
  await assert.rejects(call(apply), /Public digest/);
  assert.equal(objects.has("next/feed-v2.json"), false);
  assert.equal(objects.has("next/rollout.json"), false);
  store.stale = undefined;
  await call(apply);
});

it("recovers a half-written promotion only under its original approval digest", async t => {
  const { prepare, call, store, writes, args, preview, write, live } = setup(t);
  await call(await prepare());
  await call(await prepare(4, 25, 50));
  const promote = args("promote", 2, "--tag", tag(4), "--mac", "100", "--windows", "100");
  const { sha256 } = await preview(promote);
  const approved = [...promote, "--sha256", sha256, "--approval", "fixture"];
  store.interrupt = writes.length + 3;
  await assert.rejects(call(approved), /lost acknowledgement/);
  assert.equal(writes.at(-1), "next/latest.json");
  assert.equal(live().sequence, 2);
  await assert.rejects(call(args("verify", 2)), /Incomplete/);
  await assert.rejects(write(args("renew", 2, "--hours", "24")), /original plan/);
  await call(approved);
  assert.equal(live().sequence, 3);
});

it("allows a signed expired feed to be renewed but never verified for install", async t => {
  const { prepare, call, ctx, write, args, live } = setup(t);
  await call(await prepare());
  ctx.now = () => time + 14 * 86400000;
  await assert.rejects(call(args("verify", 1)), /stale/);
  await write(args("renew", 1, "--hours", "336"));
  assert.equal(live().sequence, 2);
  assert.equal((await call(args("verify", 2))).verified, true);
});

it("pause takes over a half promotion, fences late writes and needs no public historical baseline", async t => {
  const { prepare, call, store, writes, args, preview, write, live, ctx, objects } = setup(t);
  await call(await prepare());
  await call(await prepare(4, 25, 50));
  const promote = args("promote", 2, "--tag", tag(4), "--mac", "100", "--windows", "100");
  const approved = [...promote, "--sha256", (await preview(promote)).sha256, "--approval", "first"];
  store.interrupt = writes.length + 3;
  await assert.rejects(call(approved), /lost acknowledgement/);
  const stale = new Map(objects);
  ctx.now = () => time + 3600000;
  store.stale = "next/latest.json";
  const pause = args("pause", 2, "--os", "all", "--bad-version", v(4));
  const result = await write(pause);
  assert.ok(result.warnings.includes("latest.json"));
  assert.deepEqual(live().win32.revoked, [v(4)]);
  assert.ok(live().darwin.paused);
  store.stale = undefined;
  await assert.rejects(call(approved), /sequence/);
  for (const name of ["feed-v2.json", "latest.json", "rollout.json"]) {
    const path = "next/" + name;
    assert.throws(() => store.put(path, Buffer.of(0), stale.get(path).etag), /stale ETag/);
  }
  await call(args("verify", live().sequence));
});

it("pause supersedes an interrupted renewal even after Latest changes", async t => {
  const { prepare, call, store, writes, args, write, live, ctx } = setup(t);
  await call(await prepare());
  store.interrupt = writes.length + 1;
  await assert.rejects(write(args("renew", 1, "--hours", "24")), /lost/);
  ctx.githubLatest = () => "changed";
  await write(args("pause", 1, "--os", "all", "--bad-version", v(3)));
  assert.ok(live().darwin.paused && live().win32.paused);
});

it("reapproves only the same interrupted operation after expiry and a Latest change", async t => {
  const { prepare, call, store, writes, args, write, live, ctx } = setup(t);
  await call(await prepare());
  const renew = args("renew", 1, "--hours", "24");
  store.interrupt = writes.length + 1;
  await assert.rejects(write(renew), /lost/);
  ctx.now = () => time + 2 * 3600000;
  ctx.githubLatest = () => "changed";
  await assert.rejects(write([...args("renew", 1, "--hours", "48"), "--recover"]), /original/);
  await write([...renew, "--recover"]);
  assert.equal(live().notBeforeMs, ctx.now());
  await call(args("verify", live().sequence));
});

it("disabled floors cannot leak into any signature and allow explicit cleanup", async t => {
  for (const clear of [true, false]) {
    const { prepare, call, args, ctx, live, write, preview } = setup(t);
    await call(await prepare());
    ctx.floorEnabled = true;
    await write(args("floor", 1, "--min-version", v(2)));
    ctx.floorEnabled = false;
    await assert.rejects(preview(args("renew", 2, "--hours", "24")), /Floor disabled/);
    await assert.rejects(prepare(4), /Floor disabled/);
    await write(clear ? args("renew", 2, "--hours", "24", "--clear-floor") :
      args("pause", 2, "--os", "mac", "--bad-version", v(3)));
    assert.equal(live().darwin.minVersion, null);
    assert.equal(live().win32.minVersion, null);
  }
});

it("rollback restores only paused systems and mixed feeds remain operable", async t => {
  const { prepare, call, args, write, live } = setup(t);
  await call(await prepare());
  await call(await prepare(4));
  const windows = live().win32;
  await write(args("pause", 2, "--os", "mac", "--bad-version", v(4)));
  await write(args("rollback", 3, "--from-version", v(4), "--rollback-to", v(3)));
  assert.deepEqual(live().win32, windows);
  assert.equal(live().darwin.targets[0].version, v(3));
  await write(args("pause", 4, "--os", "windows", "--bad-version", v(4)));
  assert.ok(live().win32.paused);
});

it("rejects no-op promotion but permits expansion beside a paused OS", async t => {
  const { prepare, call, args, write, live, preview } = setup(t);
  await call(await prepare());
  await assert.rejects(preview(args("promote", 1, "--tag", tag(3), "--mac", "100", "--windows", "100")), /increase/);
  await call(await prepare(4, 10, 25));
  await write(args("pause", 2, "--os", "mac", "--bad-version", v(4)));
  await write(args("promote", 3, "--tag", tag(4), "--mac", "0", "--windows", "50"));
  assert.equal(live().win32.percentage, 50);
  assert.ok(live().darwin.paused);
});

it("reapproval preserves immutable snapshots and binds all three observed ETags", async t => {
  for (const name of ["feed-v2.json", "rollout.json", "latest.json", null]) {
    const { prepare, call, store, writes, args, preview, live, ctx, objects } = setup(t);
    await call(await prepare());
    await call(await prepare(4, 25, 50));
    const promote = args("promote", 2, "--tag", tag(4), "--mac", "100", "--windows", "100");
    const prev = await preview(promote);
    store.interrupt = writes.length + 3;
    await assert.rejects(call([...promote, "--sha256", prev.sha256, "--approval", "first"]), /lost/);
    ctx.now = () => time + 7200000;
    ctx.githubLatest = () => "changed";
    const action = [...promote, "--recover"];
    const digest = (await preview(action)).sha256;
    const commit = () => call([...action, "--sha256", digest, "--approval", "fresh"]);
    if (name) {
      objects.get("next/" + name).etag = "concurrent";
      await assert.rejects(commit());
      assert.equal(live().sequence, 2);
    } else {
      await commit();
      assert.equal(live().win32.percentage, 100);
      await call(args("verify", live().sequence));
    }
  }
});

it("retries an interrupted emergency takeover under the same approval", async t => {
  const { prepare, call, store, writes, args, preview, write, live } = setup(t);
  await call(await prepare());
  store.interrupt = writes.length + 1;
  await assert.rejects(write(args("renew", 1, "--hours", "24")), /lost/);
  const pause = args("pause", 1, "--os", "all", "--bad-version", v(3));
  const approved = [...pause, "--sha256", (await preview(pause)).sha256, "--approval", "emergency"];
  store.interrupt = writes.length + 2;
  await call(approved);
  assert.ok(live().darwin.paused);
  await call(approved);
  assert.ok(live().darwin.paused && live().win32.paused);
});

it("fences delayed promotions before, during and after every emergency write", async t => {
  for (const target of ["feed-v2.json", "latest.json", "rollout.json"]) {
    for (const step of ["feed-v2.json", "latest.json", "rollout.json"]) {
      for (const when of ["before", "after"]) {
        const { call, prepare, write, preview, args, live, store, writes } = setup(t);
        await call(await prepare());
        await call(await prepare(4, 10, 0));
        const put = store.put;
        let delayed;
        store.put = (...a) => {
          if (a[0] === "next/" + target) { delayed = a; throw Error("deferred"); }
          put(...a);
        };
        await assert.rejects(write(args("promote", 2, "--tag", tag(4), "--mac", "100", "--windows", "100")), /deferred/);
        const pause = args("pause", 2, "--os", "all", "--bad-version", v(4), "--at", String(time));
        const approved = [...pause, "--sha256", (await preview(pause)).sha256, "--approval", "incident"];
        let injected = false;
        const inject = () => {
          injected = true;
          try { put(...delayed); }
          catch (error) { assert.match(error.message, /stale ETag/); }
        };
        const attempts = [];
        store.put = (...a) => {
          attempts.push(a[0]);
          const release = !injected && a[0] === "next/" + step;
          if (release && when === "before") inject();
          put(...a);
          if (release && when === "after") inject();
        };
        await call(approved);
        assert.equal(attempts[0], "next/feed-v2.json");
        assert.ok(injected, target + " " + step + " " + when);
        assert.ok(live().darwin.paused && live().win32.paused);
        assert.deepEqual(live().darwin.revoked, [v(4)]);
        assert.throws(() => put(...delayed), /stale ETag/);
        await call(args("verify", live().sequence));
        const count = writes.length;
        await call(approved);
        assert.equal(writes[count], "next/feed-v2.json");
        assert.throws(() => put(...delayed), /stale ETag/);
        await call(args("verify", live().sequence));
      }
    }
  }
});

it("bounds pause contention and never reuses approval for another system", async t => {
  const { prepare, call, args, preview, store, objects } = setup(t);
  await call(await prepare());
  const pause = args("pause", 1, "--os", "mac", "--bad-version", v(3));
  const approved = [...pause, "--sha256", (await preview(pause)).sha256, "--approval", "incident"];
  await assert.rejects(call(approved.map(a => a === "mac" ? "windows" : a)), /Approval/);
  let attempts = 0;
  store.put = key => {
    assert.equal(key, "next/feed-v2.json");
    objects.get(key).etag = "competing-" + ++attempts;
    throw Error("stale ETag");
  };
  await assert.rejects(call(approved), /contention/);
  assert.equal(attempts, 4);
});

const pendingLive = /Origin updated, but the new feed is not yet live for users/;

it("fails pause and the CLI when the public feed stays stale, without undoing either origin pause", async t => {
  const { call, prepare, args, write, preview, store, ctx, live } = setup(t);
  await call(await prepare());
  const pause = args("pause", 1, "--os", "all", "--bad-version", v(3));
  const { sha256, feed } = await preview(pause);
  const before = store.get("next/feed-v2.json");
  store.stale = "next/feed-v2.json";
  await assert.rejects(write(pause), pendingLive);
  assert.ok(live().darwin.paused && live().win32.paused);

  // Exercise the real CLI with the same public input and a fixed signed reply.
  const dir = mkdtempSync(join(tmpdir(), "stale-live-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, "fixture.mjs");
  writeFileSync(config, `
    export const test = ${JSON.stringify(testConfig)}, beta = { bucket: "fake-beta" };
    let live = { bytes: Buffer.from(${JSON.stringify(before.bytes)}), etag: "old" };
    export const connect = () => ({
      ...test, now: () => ${time}, backoff: [0],
      publicKeyPem: ${JSON.stringify(ctx.publicKeyPem)},
      sign: () => Buffer.from(${JSON.stringify(ctx.sign(feed))}),
      store: {
        get: key => key === "next/feed-v2.json" ? live : null,
        put: (key, bytes) => { live = { bytes, etag: "new" }; },
        publicDigest: () => "stale"
      }
    });
  `);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./next-sync.mjs", import.meta.url)),
    ...pause, "--config", config, "--sha256", sha256, "--approval", "fixture"], { encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, pendingLive);
  assert.equal(result.stdout, "");
});

it("reports a committed promotion when only post-write live readback lags", async t => {
  const { call, prepare, args, write, store, live } = setup(t);
  await call(await prepare());
  await call(await prepare(4, 10, 0));
  const put = store.put;
  store.put = (...input) => {
    put(...input);
    if (input[0] === "next/feed-v2.json") store.stale = input[0];
  };
  await assert.rejects(write(args("promote", 2, "--tag", tag(4), "--mac", "100", "--windows", "100")), pendingLive);
  assert.equal(live().darwin.percentage, 100);
  assert.equal(live().win32.percentage, 100);
});

it("reapproves an expired apply after losing a signed snapshot PUT acknowledgement", async t => {
  for (const name of ["feed-v2.json", "full.json"]) {
    const { store, objects, ctx, call, prepare, args, live } = setup(t);
    const apply = await prepare();
    const path = "next/" + v(3) + "/" + name;
    const put = store.put;
    store.put = (...input) => {
      put(...input);
      if (input[0] === path) throw Error("lost snapshot acknowledgement");
    };
    await assert.rejects(call(apply), /lost snapshot/);
    store.put = put;
    const snapshot = objects.get(path);
    assert.ok(snapshot && !objects.has("next/feed-v2.json"));
    ctx.now = () => time + 7200000;
    await assert.rejects(call(apply), /Expired approval/);
    const approved = await prepare(3, 100, 100, "-recovery");
    await call(approved);
    assert.equal(objects.get(path), snapshot);
    assert.equal(live().sequence, 2);
    assert.equal(live().notBeforeMs, ctx.now());
    await call(args("verify", 2));
  }
});

it("pins both snapshots across repeated reapproval and rejects substitutions before switching", async t => {
  const { store, objects, ctx, call, prepare, args, live, writes } = setup(t);
  await call(await prepare());
  const first = await prepare(4);
  const prefix = "next/" + v(4) + "/";
  const put = store.put;
  let stop = prefix + "feed-v2.json";
  store.put = (...input) => {
    put(...input);
    if (input[0] === stop) throw Error("lost snapshot acknowledgement");
  };
  await assert.rejects(call(first), /lost snapshot/);
  const candidate = objects.get(stop);
  assert.equal(JSON.parse(objects.get("next/rollout.json").bytes).feedDigest, digest(candidate.bytes));
  ctx.now = () => time + 7200000;
  await assert.rejects(prepare(5, 100, 100, "-wrong-version"), /original operation/);
  await assert.rejects(prepare(4, 10, 0, "-wrong-rollout"), /original operation/);
  stop = prefix + "full.json";
  await assert.rejects(call(await prepare(4, 100, 100, "-second")), /lost snapshot/);
  const full = objects.get(stop);
  assert.notDeepEqual(full.bytes, candidate.bytes);
  ctx.now = () => time + 14400000;
  const final = await prepare(4, 100, 100, "-third");
  const count = writes.length;
  const original = candidate.bytes;
  for (const bytes of [Buffer.from("{}"), full.bytes, objects.get("next/feed-v2.json").bytes]) {
    candidate.bytes = bytes;
    await assert.rejects(call(final));
    assert.equal(writes.length, count);
    assert.equal(candidate.bytes, bytes);
    assert.equal(live().sequence, 1);
  }
  candidate.bytes = original;
  await assert.rejects(call(final.slice(0, -2)), /Approval/);
  await call(final);
  assert.equal(objects.get(prefix + "feed-v2.json"), candidate);
  assert.equal(objects.get(prefix + "full.json"), full);
  assert.equal(live().sequence, 4);
  await call(args("verify", 4));
});

it("recovers when an earlier approved snapshot wins during journal takeover", async t => {
  for (const name of ["feed-v2.json", "full.json"]) {
    for (const retry of ["same", "fresh"]) {
      const { store, objects, call, prepare, ctx, live, args, writes } = setup(t);
      const path = "next/" + v(3) + "/" + name;
      const journal = "next/rollout.json";
      const put = store.put;
      let delayed;
      store.put = (...input) => {
        if (input[0] === path) { delayed = input; throw Error("pending"); }
        put(...input);
      };
      await assert.rejects(call(await prepare()), /pending/);
      ctx.now = () => time + 1000;
      const takeover = await prepare(3, 100, 100, "-b");
      store.put = (...input) => {
        if (input[0] === journal) put(...delayed);
        put(...input);
      };
      await assert.rejects(call(takeover), /Immutable object differs/);
      store.put = put;
      const winner = objects.get(path);
      assert.equal(winner.bytes, delayed[1]);
      assert.ok(!objects.has("next/feed-v2.json"));
      // Even a valid signature on a different, unapproved sequence must fail.
      const payload = JSON.parse(winner.bytes).payload;
      objects.set(path, { ...winner, bytes: ctx.sign({ ...payload, sequence: 73 }) });
      await assert.rejects(call(takeover), /Different immutable snapshot/);
      assert.ok(!objects.has("next/feed-v2.json"));
      objects.set(path, winner);
      const pending = objects.get(journal);
      store.stale = path;
      await assert.rejects(call(takeover), /Public digest/);
      assert.equal(objects.get(journal), pending);
      store.stale = undefined;
      if (retry === "fresh") ctx.now = () => time + 7200000;
      const recovery = retry === "same" ? takeover : await prepare(3, 100, 100, "-c");
      if (retry === "same") {
        store.put = (...input) => {
          put(...input);
          if (input[0] === journal) throw Error("lost pin acknowledgement");
        };
        await assert.rejects(call(recovery), /lost pin acknowledgement/);
        assert.ok(!objects.has("next/feed-v2.json"));
        store.put = put;
      }
      await call(recovery);
      assert.equal(objects.get(path), winner);
      assert.equal(writes.filter(key => key === path).length, 1);
      assert.equal(JSON.parse(objects.get(journal).bytes).snapshotDigests[name], digest(winner.bytes));
      assert.equal(live().sequence, retry === "same" ? 2 : 3);
      await call(args("verify", live().sequence));
    }
  }
});

it("rejects both reserved versions in the public feed signer", t => {
  const dir = mkdtempSync(join(tmpdir(), "reserved-feed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = join(dir, "public.pem");
  const file = join(dir, "app.zip");
  writeFileSync(pub, publicKey.export({ type: "spki", format: "pem" }));
  writeFileSync(file, "fixture");
  for (const n of [998, 999, 1000]) {
    const out = join(dir, v(n));
    writeFileSync(join(dir, "OpenDesign-" + v(n) + "-darwin-arm64.dmg"), "fixture");
    const result = spawnSync(process.execPath, [...feedFixture(v(n), "darwin-arm64", digest("fixture")),
      fileURLToPath(new URL("./update-feed.mjs", import.meta.url)),
      "sign", "darwin-arm64", v(n), pub, file, "24", out, "--run", "42"], {
      input: privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    assert.equal(result.status, n === 998 ? 0 : 1);
    assert.equal(existsSync(out), n === 998);
  }
});

it("lets a protected pause commit while a promotion holds its journal and fences the late writer", async t => {
  const { deploy, promotion, pause, store, live } = await protectedRace(t);
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const publicDigest = store.publicDigest;
  store.publicDigest = async (...args) => {
    const result = await publicDigest(...args);
    if (args[0] === "next/rollout.json" && JSON.parse(store.get(args[0]).bytes).sequence === 3) {
      store.publicDigest = publicDigest;
      started.resolve();
      await release.promise;
    }
    return result;
  };
  const pending = deploy(promotion);
  await started.promise;
  try {
    assert.equal((await deploy(pause)).sequence, 3);
    assert.ok(live().win32.paused && live().darwin.paused);
  } finally { release.resolve(); }
  await assert.rejects(pending, /Concurrent writer/);
  await assert.rejects(deploy(promotion), /Stale sequence/);
  assert.deepEqual(live().win32.revoked, [v(4)]);
});

it("requires a new protected pause signature when promotion wins the conditional live write", async t => {
  const { deploy, promotion, pause, store, live, approvePause } = await protectedRace(t);
  const put = store.put;
  let delayed;
  store.put = (...args) => {
    if (args[0] === "next/feed-v2.json") { delayed = args; throw Error("delayed promotion"); }
    put(...args);
  };
  await assert.rejects(deploy(promotion), /delayed promotion/);
  store.put = (...args) => {
    assert.equal(args[0], "next/feed-v2.json");
    store.put = put;
    put(...delayed);
    put(...args);
  };
  await assert.rejects(deploy(pause), /Stale sequence/);
  assert.equal(live().sequence, 3);
  assert.equal(live().win32.percentage, 50);
  await assert.rejects(deploy(pause), /Stale sequence/);
  assert.equal((await deploy(await approvePause("3"))).sequence, 4);
  assert.ok(live().win32.paused && live().darwin.paused);
});

it("retries a protected pause after a 503 without reading or writing any writer state", async t => {
  const { deploy, pause, store, live, approvePause, writes, objects } = await protectedRace(t);
  const get = store.get, put = store.put;
  objects.set("next/writers.json", { bytes: Buffer.from("unavailable"), etag: "old" });
  store.get = key => {
    assert.notEqual(key, "next/writers.json");
    return get(key);
  };
  store.put = key => {
    assert.equal(key, "next/feed-v2.json");
    store.put = put;
    throw Error("503");
  };
  await assert.rejects(deploy(pause), /503/);
  assert.equal(live().sequence, 2);
  assert.equal((await deploy(await approvePause("2"))).sequence, 3);
  assert.ok(live().win32.paused && live().darwin.paused);
  assert.ok(!writes.includes("next/writers.json"));
});

async function protectedRace(t) {
  const fixture = setup(t);
  const { ctx, signPreview, call, prepare } = fixture;
  const start = Date.now();
  ctx.now = () => start;
  await call(await prepare());
  await call(await prepare(4, 10, 10));
  ctx.now = Date.now;
  let run = 100;
  const deploy = request => operate(request, { ...ctx, ...binding }, ++run, "d".repeat(40));
  const approve = async (action, args) => signPreview(await deploy({ channel: "test", action, args }));
  const approvePause = sequence => approve("pause", { sequence, os: "all", "bad-version": v(4) });
  const promotion = await approve("promote", { sequence: "2", tag: tag(4), mac: "50", windows: "50" });
  return { ...fixture, deploy, promotion, pause: await approvePause("2"), approvePause };
}

it("rehearses protected operations with offline approvals and an actual staged download", async t => {
  const { ctx, writes, signPreview, objects, live, dir } = setup(t);
  ctx.now = Date.now;
  const deploy = request => operate(request, { ...ctx, ...binding, floorEnabled: request.action === "floor" }, 101, "d".repeat(40));
  const request = (action, args, extra) => ({ action, args, channel: "test", ...extra });
  const plan = (n, percent) => request("plan", {
    tag: tag(n), baseline: n === 3 ? "none" : v(3), "candidate-run": "123", mac: percent, windows: percent,
  });
  const preview = async input => {
    const before = writes.length;
    const result = await deploy(input);
    assert.equal(writes.length, before);
    return signPreview(result);
  };
  const verify = async sequence => {
    const result = await deploy(request("verify", { sequence: String(sequence) }));
    assert.deepEqual(result, { sequence, verified: true });
    const { darwin, win32 } = live();
    assert.equal(win32.percentage, darwin.percentage);
    console.log("verified", sequence, win32.targets[0].version, win32.percentage + "%",
      "paused=" + win32.paused, "floor=" + win32.minVersion, "revoked=" + win32.revoked.join(","));
  };
  const advance = async (sequence, input) => {
    const approved = await preview(input);
    assert.equal((await deploy(approved)).sequence, sequence);
    await verify(sequence);
  };
  assert.ok(matchesRoot("test", new URL(roots.test).origin));
  assert.ok(matchesRoot("test", roots.test));
  for (const wrong of [roots.beta, roots.test + "extra", "", undefined]) assert.ok(!matchesRoot("test", wrong));
  await advance(1, plan(3, "100"));
  const next = await preview({ ...plan(4, "10"), interruptAfterJournal: true });
  const before = writes.length;
  await assert.rejects(deploy({ ...next, bundle: 102 }), /Unapproved/);
  await assert.rejects(deploy({ ...next, signed: { ...next.signed, signatureBase64: "invalid" } }), /signature/);
  await assert.rejects(deploy({ ...next, channel: "beta" }), /Invalid operation/);
  await assert.rejects(deploy({ ...next, sha: "a".repeat(40) }), /Invalid operation/);
  assert.equal(writes.length, before);
  await assert.rejects(deploy(next), /interrupted after journal/);
  assert.equal(live().sequence, 1);
  assert.equal(writes.at(-1), "next/rollout.json");
  console.log("lost journal PUT acknowledgement, live still 1, replaying the same approval");
  await deploy(next);
  await verify(2);
  const promote = (sequence, p) => request("promote", { sequence, tag: tag(4), mac: p, windows: p });
  await advance(3, promote("2", "50"));
  await advance(4, promote("3", "100"));
  await advance(5, request("floor", { sequence: "4", "min-version": v(4) }));
  const policy = { disableAutoUpdates: false, primaryRootRevoked: false, revokedShellVersions: [], source: "built-in" };
  const admission = { now: Date.now(), online: true, platform: "win32", currentVersion: v(3),
    policy, effectiveArch: "x64", feed: live() };
  assert.equal(admitUpdateV2(admission).blockNewTasks, false);
  assert.equal(admitUpdateV2({ ...admission, floorEnabled: true }).blockNewTasks, true);
  await advance(6, request("renew", { sequence: "5", hours: "336" }, { clearFloor: true }));
  const signal = new AbortController().signal;
  const downloads = [];
  for (const [platform, arch] of [["win32", "x64"], ["darwin", "arm64"], ["darwin", "x64"]]) {
    const client = {
      root: dir, source: { channel: "test", url: roots.test, publicKeyPem: ctx.publicKeyPem },
      target: { version: v(3), platform, arch },
      state: () => ({ policy, effectiveArch: arch }),
      read: async (url, _, receive) => {
        assert.ok(url.startsWith(roots.test));
        await receive(objects.get("next/" + url.slice(roots.test.length)).bytes);
      },
    };
    const staged = await stageUpdateV2(client, signal, async () => true);
    assert.equal(staged.item.version, v(4));
    assert.ok(existsSync(staged.file));
    assert.equal(staged.item.arch, arch);
    assert.equal(staged.item.platform, platform);
    downloads.push({ client, staged });
  }
  await assert.rejects(deploy(request("pause", { sequence: "5", os: "all", "bad-version": v(4) })), /Stale sequence/);
  await advance(7, request("pause", { sequence: "6", os: "all", "bad-version": v(4) }));
  for (const { client, staged } of downloads) {
    assert.equal(await checkUpdateV2(client, signal, staged.item), undefined);
    await staged.dispose();
    assert.equal(existsSync(staged.file), false);
    console.log(staged.item.platform, staged.item.arch, "staged beta.4 denied at online recheck, discarded before install");
  }
  await advance(8, request("rollback", { sequence: "7", "from-version": v(4), "rollback-to": v(3) }));
  assert.deepEqual(live().win32.revoked, [v(4)]);
  for (const { client, staged } of downloads) assert.equal(await checkUpdateV2(client, signal, staged.item), undefined);
});

it("requires a successful public check for new candidates on both plan and apply", async t => {
  const { ctx, prepare, call, writes } = setup(t);
  await call(await prepare());
  const apply = await prepare(5);
  const count = writes.length;
  const candidate = ctx.candidate;
  for (const result of ["missing", "failure", "skipped", "cancelled", "step-failed"]) {
    ctx.candidate = (...args) => {
      const data = candidate(...args);
      const gate = data.jobs.find(j => j.name === "public-check");
      if (result === "missing") data.jobs.splice(data.jobs.indexOf(gate), 1);
      else if (result === "step-failed") gate.steps[0].conclusion = "failure";
      else gate.conclusion = result;
      return data;
    };
    await assert.rejects(prepare(5), /evidence/);
    await assert.rejects(call(apply), /evidence/);
    assert.equal(writes.length, count);
  }
});
