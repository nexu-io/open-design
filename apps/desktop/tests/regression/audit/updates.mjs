import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { readUpdateAttempt, resolveEffectiveUpdateArch, checkUpdateV2, updateRoot } from "@open-design/desktop-adapters";
import { parseUpdateFeedV2, admitUpdateV2 } from "@open-design/desktop-core";

export async function updates(key, root) {
  const previous = "1.0.0-beta.3", next = "1.0.0-beta.4";
  if (key === "ack" || key === "handoff") {
    function stage(version) {
      const tmp = join(root, "incoming");
      writeFileSync(tmp, JSON.stringify({ minReaderVersion: 1, writerVersion: 1,
        data: { previous, next: version, pending: true } }));
      renameSync(tmp, join(root, "update-recovery.json"));
    }
    stage(next);
    const first = readUpdateAttempt(root);
    assert.equal(first.previous, previous);
    assert.equal(first.next, next);
    if (key === "ack") {
      const newer = "1.0.0-beta.5";
      stage(newer);
      await first.acknowledge();
      assert.equal(readUpdateAttempt(root).next, newer);
    } else {
      await first.acknowledge();
      assert.equal(readUpdateAttempt(root), undefined);
    }
    return;
  }
  if (key === "arch") {
    const actual = resolveEffectiveUpdateArch({ platform: "darwin", channel: "test", currentArch: "x64",
      runningUnderArm64Translation: true, arm64MigrationEnabled: true });
    assert.equal(actual.effectiveArch, "arm64");
    assert.equal(actual.crossArchDeltaAllowed, false);
    assert.match(actual.feedPath, /mac-arm64/);
    return;
  }
  if (key === "expired") {
    const feed = parseUpdateFeedV2(JSON.parse(readFileSync("packaging/release/feed-v2.fixture.json", "utf8")));
    const request = { feed, online: true, platform: "win32", effectiveArch: "x64", currentVersion: previous,
      policy: { revokedShellVersions: [] }, staged: feed.win32.targets[0] };
    assert.equal(admitUpdateV2({ ...request, now: feed.notAfterMs - 1 }).item.version, request.staged.version);
    assert.equal(admitUpdateV2({ ...request, now: feed.notAfterMs }), undefined);
    return;
  }
  const abort = new AbortController();
  let read = false;
  const download = checkUpdateV2({
    source: { url: updateRoot("test"), channel: "test" }, root,
    async read(_, signal, receive) {
      await receive(Buffer.alloc(16384));
      read = true;
      if (key === "aborted") abort.abort();
      else await receive(Buffer.alloc(1));
    },
  }, abort.signal);
  assert.ok(["aborted","oversized"].includes(key));
  await assert.rejects(download, key === "aborted" ? /aborted/i : /Oversized update feed/);
  assert.ok(read);
  assert.deepEqual(readdirSync(root), []);
}
