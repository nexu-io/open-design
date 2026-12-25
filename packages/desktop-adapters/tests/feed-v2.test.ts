import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { it } from "node:test";
import { admitUpdateV2, parseUpdateFeedV2, updateCohortV2 } from "@open-design/desktop-core";
import { signUpdateFeedV2, verifyUpdateFeedV2, isUpdateVersion } from "@open-design/desktop-adapters";
import { readFileSync } from "node:fs";

const fixture = JSON.parse(readFileSync(new URL("../../../packaging/release/feed-v2.fixture.json", import.meta.url), "utf8"));

const keys = generateKeyPairSync("ed25519");
const pub = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
const sign = (payload: unknown) => signUpdateFeedV2(payload,
  keys.privateKey.export({ format: "pem", type: "pkcs8" }).toString());
const now = fixture.notBeforeMs;
const feed = parseUpdateFeedV2(fixture);
const bytes = sign(feed);
const verify = (data = bytes, last = null, time = now) => verifyUpdateFeedV2(data, pub, "test", time, last);

it("authenticates channel, validity and the persisted canonical high water mark", () => {
  const { checkpoint } = verify();
  assert.deepEqual(verify(bytes, checkpoint, feed.notAfterMs - 1).feed, feed);
  assert.throws(() => verify(bytes, null, now - 1));
  assert.throws(() => verify(bytes, null, feed.notAfterMs));
  assert.throws(() => verifyUpdateFeedV2(bytes, pub, "beta", now, null));
  assert.throws(() => verify(Buffer.alloc(16385)));
  for (const change of [{ sequence: 3 }, { channel: "beta" }, { digest: "invalid" }, { digest: "f".repeat(64) }]) {
    assert.throws(() => verify(bytes, { ...checkpoint, ...change }));
  }
  for (const mutate of [p => p.percentage++, p => p.targets[0].sha256 = "a".repeat(64)]) {
    const obj = JSON.parse(bytes.toString());
    mutate(obj.payload.darwin);
    assert.throws(() => verify(Buffer.from(JSON.stringify(obj))), /signature/);
    assert.throws(() => verify(sign(obj.payload), checkpoint), /replay/);
  }
  assert.equal(verify(sign({ ...feed, sequence: 3 }), checkpoint).checkpoint.sequence, 3);
});

it("rejects ambiguous targets, invalid windows, URLs and unusable floors before signing", () => {
  const t = feed.win32.targets[0];
  for (const change of [{ schema: 1 }, { url: "https://example.com" }, { sequence: 0 },
    { notAfterMs: now }, { notAfterMs: feed.notAfterMs + 1 }]) assert.throws(() => sign({ ...feed, ...change }));
  for (const change of [{ paused: true }, { percentage: "" }, { percentage: 101 }, { percentage: -1 },
    { minVersion: "1.0.0-beta.11" }, { minVersion: t.version, percentage: 10 }, { revoked: [t.version] },
    { targets: [] }, { targets: [t, t] }, ...[{ arch: "arm64" }, { filename: "../a.exe" }, { size: 2 ** 30 + 1 },
      { version: "1.0.0-beta.01" }, { sha256: "bad" }].map(c => ({ targets: [{ ...t, ...c }] }))]) {
    assert.throws(() => sign({ ...feed, win32: { ...feed.win32, ...change } }));
  }
});

const policy = { disableAutoUpdates: false, primaryRootRevoked: false, revokedShellVersions: [],
  source: "built-in", requiredMinShellVersion: "1.0.0-beta.10" };
const input = { feed, now, online: true, platform: "darwin", effectiveArch: "arm64",
  currentVersion: "1.0.0-beta.9", cohort: 0, policy };
it("keeps stable OS buckets across versions and admits exactly the requested fraction", () => {
  const seed = new Uint8Array(16);
  const bucket = updateCohortV2(feed, "darwin", seed);
  assert.equal(bucket, updateCohortV2({ ...feed, sequence: 4 }, "darwin", seed));
  assert.notEqual(bucket, updateCohortV2(feed, "win32", seed));
  assert.throws(() => updateCohortV2(feed, "win32", seed.subarray(1)));
  for (const percentage of [0, 1, 10, 25, 50, 100]) {
    const next = { ...feed, darwin: { ...feed.darwin, percentage } };
    const limit = Math.floor(percentage * 2 ** 32 / 100);
    for (const cohort of [undefined, 0, limit - 1, limit, bucket, 2 ** 32 - 1]) {
      assert.equal(!!admitUpdateV2({ ...input, feed: next, cohort }),
        percentage === 100 || (cohort !== undefined && cohort >= 0 && cohort < limit));
    }
  }
});

it("rechecks availability, identity, revocation and reachable floors at commit", () => {
  const staged = admitUpdateV2(input).item;
  assert.ok(isUpdateVersion(staged.version));
  assert.ok(admitUpdateV2({ ...input, staged }));
  for (const change of [{ online: false }, { now: feed.notAfterMs }, { currentVersion: "invalid" },
    { currentVersion: staged.version }, { currentVersion: "1.0.0-beta.11" }, { platform: "win32" },
    { staged: { ...staged, version: input.currentVersion } }, { staged: { ...staged, sha256: "0".repeat(64) } },
    ...[{ disableAutoUpdates: true }, { primaryRootRevoked: true }, { revokedShellVersions: [staged.version] }]
      .map(p => ({ policy: { ...policy, ...p } }))]) assert.equal(admitUpdateV2({ ...input, ...change }), undefined);
  const paused = { ...feed, darwin: { ...feed.darwin, paused: true, percentage: 0, revoked: [staged.version] } };
  assert.equal(admitUpdateV2({ ...input, feed: paused, staged }), undefined);
  const win = { ...input, platform: "win32", effectiveArch: "x64", floorEnabled: true };
  assert.equal(admitUpdateV2(win).blockNewTasks, false);
  const required = { ...feed, win32: { ...feed.win32, minVersion: staged.version } };
  assert.equal(admitUpdateV2({ ...win, feed: required, floorEnabled: false }).blockNewTasks, false);
  assert.equal(admitUpdateV2({ ...win, feed: required }).blockNewTasks, true);
  const trusted = { ...policy, source: "verified-envelopes" };
  assert.equal(admitUpdateV2({ ...win, policy: trusted }).blockNewTasks, true);
  assert.equal(admitUpdateV2({ ...win, feed: required,
    policy: { ...trusted, requiredMinShellVersion: "1.0.0-beta.11" } }).blockNewTasks, false);
});
