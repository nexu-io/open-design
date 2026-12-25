// This transport check must also run in the dependency-free publication draft.
import assert from "node:assert/strict";
import { it } from "node:test";
import { digest, downloadPublic, roots, r2Store, scope } from "./next-store.mjs";

const testConfig = { channel: "test", bucket: "fake-test", prefix: "next/", publicRoot: roots.test };

it("confines conditional R2 operations to the selected root and verifies anonymous GET and Range", async () => {
  const key = scope(testConfig);
  for (const name of ["../opentv", "/other", "x/%2e", "a?b"]) assert.throws(() => key(name));
  const calls = [];
  const store = r2Store({ ...testConfig, env: {}, endpoint: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com" },
    (_, args) => { calls.push(args); return { status: 0, stdout: "{}" }; });
  assert.throws(() => store.put("other/path", Buffer.of(1)), /prefix/);
  store.put(key("feed-v2.json"), Buffer.of(1), null, "no-cache");
  store.put(key("feed-v2.json"), Buffer.of(2), "old", "no-cache");
  assert.deepEqual(calls[0].slice(-2), ["--if-none-match", "*"]);
  assert.deepEqual(calls[1].slice(-2), ["--if-match", "old"]);
  const url = new URL("a.zip", roots.test);
  let mode = "ok";
  const request = (_, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    if (init.method === "HEAD") return new Response(null, { headers: { "content-length": "1" } });
    if (init.headers) return new Response(null, { status: mode === "range" ? 200 : 206,
      headers: { "content-range": "bytes 0-0/1" } });
    return new Response(mode === "overflow" ? "xx" : "x", { headers: { "cache-control": "no-cache" } });
  };
  assert.equal(await downloadPublic(url, 1, "no-cache", request), digest("x"));
  for (mode of ["range", "overflow"]) await assert.rejects(downloadPublic(url, 1, "no-cache", request));
});
