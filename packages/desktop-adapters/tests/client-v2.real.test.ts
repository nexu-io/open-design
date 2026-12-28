import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { armStartupRecovery, checkUpdateV2, reachedStudio, signUpdateFeedV2, stageUpdateV2, startupUpdateStatus, updateRoot, UpdateStateError } from "@open-design/desktop-adapters";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "desktop-v2-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const pair = generateKeyPairSync("ed25519");
  const feed = JSON.parse(readFileSync(new URL("../../../packaging/release/feed-v2.fixture.json", import.meta.url), "utf8"));
  feed.notBeforeMs = Date.now() - 5000;
  feed.notAfterMs = Date.now() + 60000;
  const policy = { disableAutoUpdates: false, primaryRootRevoked: false, source: "built-in", revokedShellVersions: [] };
  const urls = [];
  const client = {
    root, source: { url: updateRoot("test"), channel: "test", publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }) },
    target: { platform: "win32", arch: "x64", version: "1.0.0-beta.9" },
    state: () => ({ policy, effectiveArch: "x64" }),
    async read(url, signal, receive) {
      signal.throwIfAborted();
      urls.push(url);
      const bytes = url.endsWith("feed-v2.json") ?
        signUpdateFeedV2(feed, pair.privateKey.export({ type: "pkcs8", format: "pem" })) :
        Buffer.from(client.body ?? feed.win32.targets[0].filename);
      await receive(bytes.subarray(0, 2));
      await receive(bytes.subarray(2));
    },
  };
  return { feed, client, root, urls, policy, check: staged => checkUpdateV2(client, new AbortController().signal, staged),
    stage: () => stageUpdateV2(client, new AbortController().signal, async () => true) };
}

it("binds a fresh commit decision to the exact staged bytes and persists rejected rollouts", async t => {
  const { check, stage, feed, root, urls } = fixture(t);
  const staged = await stage();
  assert.deepEqual(urls, [updateRoot("test") + "feed-v2.json",
    updateRoot("test") + "1.0.0-beta.10/" + feed.win32.targets[0].filename]);
  assert.equal(readFileSync(staged.file, "utf8"), feed.win32.targets[0].filename);
  assert.ok(await check(staged.item));
  assert.equal(await check({ ...staged.item, version: "1.0.0-beta.8" }), undefined);
  assert.equal(await check({ ...staged.item, sha256: "0".repeat(64) }), undefined);
  feed.sequence++;
  feed.win32.paused = true;
  feed.win32.percentage = 0;
  feed.win32.revoked = [staged.item.version];
  assert.equal(await check(staged.item), undefined);
  assert.equal(await stage(), undefined);
  assert.equal(urls.filter(url => url.endsWith(".exe")).length, 1);
  feed.sequence--;
  await assert.rejects(check(), /replay/);
  feed.sequence++;
  feed.win32.revoked = [];
  await assert.rejects(check(), /replay/);
  await staged.dispose();
  writeFileSync(join(root, "opendesign-next-test-test-update.json"), "{");
  await assert.rejects(check(), UpdateStateError);
});

it("keeps a private cohort across checks and excludes broken seeds only from partial rollout", async t => {
  const { feed, root, check, policy } = fixture(t);
  feed.win32.percentage = 1;
  await check();
  const path = join(root, "update-cohort");
  const seed = readFileSync(path, "utf8");
  assert.match(JSON.parse(seed).data, /^[0-9a-f]{32}$/);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
  feed.sequence++;
  await check();
  assert.equal(readFileSync(path, "utf8"), seed);
  writeFileSync(path, "bad");
  assert.equal(await check(), undefined);
  assert.equal(readFileSync(path, "utf8"), "bad");
  feed.sequence++;
  feed.win32.percentage = 100;
  assert.ok(await check());
  policy.disableAutoUpdates = true;
  assert.equal(await check(), undefined);
});

it("cleans partial downloads and rejects redirects, stale feeds, tampering and oversized responses", async t => {
  const { feed, client, root, urls, check, stage } = fixture(t);
  client.source.url = updateRoot("beta");
  await assert.rejects(check(), /origin/);
  assert.equal(urls.length, 0);
  client.source.url = updateRoot("test");
  for (const body of ["x", "x".repeat(feed.win32.targets[0].size), "x".repeat(100)]) {
    client.body = body;
    await assert.rejects(stage(), /update/);
    assert.ok(!readdirSync(root).some(name => name.startsWith("od-update-")));
  }
  feed.notAfterMs = Date.now();
  await assert.rejects(check(), /stale/);
  client.read = async (_, signal, receive) => receive(Buffer.alloc(16385));
  await assert.rejects(check(), /Oversized/);
  client.read = async () => { throw Error("offline"); };
  await assert.rejects(check(), /offline/);
});

it("signals an enforceable startup minimum only for a fresh signed and reachable upgrade", async t => {
  const { feed, check, policy } = fixture(t);
  const os = feed.win32;
  os.minVersion = null;
  assert.equal((await check()).requiredAtStartup, undefined);
  os.minVersion = "1.0.0-beta.9";
  feed.sequence++;
  assert.equal((await check()).requiredAtStartup, undefined);
  os.minVersion = "1.0.0-beta.10";
  feed.sequence++;
  const offered = await check();
  assert.equal(offered.requiredAtStartup, true);
  policy.revokedShellVersions = [offered.version];
  assert.equal(await check(), undefined);
  policy.revokedShellVersions = [];
  os.minVersion = null;
  feed.sequence++;
  assert.equal((await check(offered)).requiredAtStartup, undefined);
  os.paused = true;
  os.revoked = [offered.version];
  os.percentage = 0;
  feed.sequence++;
  assert.equal(await check(offered), undefined);
});

it("schedules only a verified current minimum and keeps handoff recovery apart from feed refresh", async t => {
  const { client, feed, check, root } = fixture(t);
  const status = (target = client.target) => startupUpdateStatus(root, "test", target);
  assert.equal(status(), "skip");
  await check();
  assert.equal(status(), "skip");
  feed.sequence++;
  feed.win32.minVersion = feed.win32.targets[0].version;
  const read = client.read;
  client.read = async (_, __, receive) => receive(Buffer.from("{}"));
  await assert.rejects(check(), /Invalid update feed/);
  assert.equal(status(), "skip");
  client.read = read;
  await check();
  assert.equal(status(), "probe");
  assert.equal(startupUpdateStatus(root, "beta", client.target), "skip");
  assert.equal(status({ ...client.target, platform: "darwin" }), "skip");
  armStartupRecovery(root, "test", client.target);
  feed.sequence++;
  await check();
  assert.equal(status(), "recover");
  reachedStudio(root, "test");
  assert.equal(status(), "probe");
  feed.sequence++;
  feed.win32.minVersion = null;
  await check();
  assert.equal(status(), "skip");
  feed.sequence++;
  feed.win32.minVersion = feed.win32.targets[0].version;
  await check();
  armStartupRecovery(root, "test", client.target);
  client.target.version = feed.win32.minVersion;
  assert.equal(status(), "skip");
  feed.sequence++;
  const next = "1.0.0-beta.11";
  feed.win32.minVersion = next;
  Object.assign(feed.win32.targets[0], { version: next, filename: "OpenDesign-" + next + "-win32-x64.exe" });
  await check();
  assert.equal(status(), "probe", "the next required update has no inherited bypass");
  t.mock.method(Date, "now", () => feed.notAfterMs);
  assert.equal(status(), "skip");
});
