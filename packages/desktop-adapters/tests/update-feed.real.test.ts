import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { cleanUpdateStaging, stageUpdate, updateFailureKind } from "@open-design/desktop-adapters";

it("requires a fresh signed newer beta and verifies every byte before handing off", async t => {
  const root = await mkdtemp(join(tmpdir(), "update-feed-"));
  const bytes = Buffer.alloc(250000, 42);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const target = { version: "1.0.0-beta.9", platform: "win32", arch: "x64" } as const;
  const item = {
    ...target, product: "opendesign-next-test", version: "1.0.0-beta.10",
    size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
    notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 60000,
  };
  const sign = (changes = {}) => signPolicyEnvelope({ ...item, ...changes },
    privateKey.export({ type: "pkcs8", format: "pem" }).toString(), "primary");
  let envelope = sign(), downloads = 0, requests = 0;
  let mode = "normal";
  const server = createServer((req, res) => {
    requests++;
    assert.equal(req.headers.cookie, undefined);
    if (req.url === "/win32-x64.json") return res.end(JSON.stringify(envelope));
    downloads++;
    if (mode === "missing") return res.writeHead(404).end();
    if (mode === "redirect") return res.writeHead(302, { Location: "/other" }).end();
    if (mode === "disconnect") {
      res.write(bytes.subarray(0, 128));
      return setImmediate(() => res.destroy());
    }
    res.end(bytes);
  });
  t.after(async () => {
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/";
  const source = { url, publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
  const check = (feed = source, allow = true) =>
    stageUpdate(feed, target, root, new AbortController().signal, () => allow);
  assert.equal(await check({ ...source, url: "" }), undefined);
  assert.equal(await check({ url, publicKeyPem: "" }), undefined);
  await assert.rejects(check({ ...source, url: "http://example.invalid/" }));
  assert.equal(requests, 0);
  envelope.payload.size++;
  await assert.rejects(check(), /signature/);
  envelope = { ...sign(), signatureBase64: "" };
  await assert.rejects(check(), /signature/);
  envelope = signPolicyEnvelope(item, privateKey.export({ type: "pkcs8", format: "pem" }).toString(), "recovery");
  await assert.rejects(check(), /signature/);
  for (const change of [{ notAfterMs: Date.now() + 15 * 86400000 }, { arch: "arm64" }, { platform: "darwin" }, { version: "1.0.0-beta.010" },
    { notAfterMs: Date.now() - 1 }, { notBeforeMs: Date.now() + 30000 }, { size: 2 ** 31 }]) {
    envelope = sign(change);
    await assert.rejects(check());
  }
  for (const version of ["1.0.0-beta.9", "1.0.0-beta.8", "0.9.0-beta.99"]) {
    envelope = sign({ version });
    assert.equal(await check(), undefined);
  }
  envelope = sign();
  assert.equal(await check(source, false), undefined);
  assert.equal(downloads, 0);
  for (const change of [{ size: bytes.length + 1 }, { size: bytes.length - 1 }, { sha256: "0".repeat(64) }]) {
    envelope = sign(change);
    await assert.rejects(check(), error => updateFailureKind(error) === "verification");
    assert.deepEqual(await readdir(root), []);
  }
  envelope = sign();
  for (mode of ["disconnect", "redirect", "missing"]) {
    await assert.rejects(check(), error => updateFailureKind(error) === "network");
    assert.deepEqual(await readdir(root), []);
  }
  mode = "normal";
  const staged = await check();
  assert.ok(staged);
  assert.deepEqual(await readFile(staged.file), bytes);
  await staged.dispose();
  assert.deepEqual(await readdir(root), []);
});

it("cleans interrupted updater downloads without touching unrelated data or linked directories", async t => {
  const root = await mkdtemp(join(tmpdir(), "update-sweep-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const url = new URL("../dist/updater/feed.js", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { downloadRelease } from ${JSON.stringify(url)};
    await downloadRelease({ platform: "darwin", sha256: "a".repeat(64), size: 256 },
      new URL("https://example.invalid/"), process.argv[1], new AbortController().signal,
      async (_, __, write) => { await write(Buffer.from("partial")); process.exit(23); });
  `, root], { encoding: "utf8", timeout: 10000 });
  assert.equal(child.status, 23, child.stderr);
  const partial = join(root, (await readdir(root))[0]!);
  const other = await mkdtemp(join(root, "od-update-"));
  const previous = await mkdtemp(join(root, ".od-rollback-"));
  const blob = "a".repeat(64) + ".zip";
  assert.equal(await readFile(join(partial, blob), "utf8"), "partial");
  await writeFile(join(other, "draft"), "saved");
  await writeFile(join(previous, blob), "previous");
  await symlink(previous, join(root, "od-update-LINK01"), "junction");
  await cleanUpdateStaging(root);
  await assert.rejects(readdir(partial), { code: "ENOENT" });
  assert.equal(await readFile(join(other, "draft"), "utf8"), "saved");
  assert.equal(await readFile(join(previous, blob), "utf8"), "previous");
});

it("keeps the v1 reader strict when the same test signer also signs v2", async t => {
  const root = await mkdtemp(join(tmpdir(), "v1-compat-"));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const fixture = JSON.parse(await readFile(new URL("../../../packaging/release/feed-v2.fixture.json", import.meta.url), "utf8"));
  const target = { version: "1.0.0-beta.1", platform: "win32", arch: "x64" } as const;
  const bytes = Buffer.from("bridge");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let payload = fixture;
  const server = createServer((req, res) => res.end(req.url === "/" + sha256 + ".exe" ?
    bytes : JSON.stringify(signPolicyEnvelope(payload, key, "primary"))));
  t.after(async () => { server.close(); await rm(root, { recursive: true, force: true }); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const source = { url: "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/",
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
  const read = () => stageUpdate(source, target, root, new AbortController().signal, () => true);
  await assert.rejects(read(), error => error instanceof Error &&
    error.message === "Invalid release" && updateFailureKind(error) === "verification");
  payload = { ...target, version: "1.0.0-beta.4", product: fixture.product, sha256,
    size: bytes.length, notBeforeMs: Date.now(), notAfterMs: Date.now() + 60000 };
  for (const beta of [1, 2, 3]) {
    const staged = await stageUpdate(source, { ...target, version: "1.0.0-beta." + beta },
      root, new AbortController().signal, () => true);
    assert.equal(staged?.item.version, "1.0.0-beta.4");
    assert.deepEqual(await readFile(staged!.file), bytes);
    await staged!.dispose();
  }
});
