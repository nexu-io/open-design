import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { it } from "node:test";
import { cleanUpdateStaging, createDownloadPart, openDownloadPart, publishDownload, removePart, HardenedSqliteStore } from "@open-design/desktop-adapters";
import { downloadRelease } from "../dist/updater/feed.js";

const bytes = Buffer.from("package");
const item = {
  product: "opendesign-next-test", version: "1.0.0-beta.4", platform: "darwin", arch: "arm64",
  sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length,
  notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 60000,
} as const;

it("keeps an unowned update even with the exact staging layout", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "stage-"));
  const dir = join(root.path, "od-update-ABC123");
  mkdirSync(dir);
  const file = join(dir, item.sha256 + ".zip");
  writeFileSync(file, "saved");
  await cleanUpdateStaging(root.path);
  assert.equal(readFileSync(file, "utf8"), "saved");
});

it("keeps a lookalike SQLite probe even with a dead PID and the exact database name", () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "probe-"));
  const db = join(root.path, "shell.sqlite");
  const tag = createHash("sha256").update(db).digest("hex").slice(0, 12);
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  const dir = join(root.path, `.od-sqlite-probe-${tag}-${pid}-12345678`);
  mkdirSync(dir);
  const file = join(dir, basename(db));
  writeFileSync(file, "saved");
  HardenedSqliteStore.open(db).close();
  assert.equal(readFileSync(file, "utf8"), "saved");
});

it("discard never recursively removes an added file or a substituted package", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "stage-"));
  const staged = await downloadRelease(item, new URL("https://example.invalid/"), root.path,
    new AbortController().signal, async (_, __, write) => { await write(bytes); });
  await cleanUpdateStaging(root.path);
  assert.deepEqual(readFileSync(staged.file), bytes, "never collect a live owner");
  const copy = join(dirname(staged.file), "saved");
  renameSync(staged.file, copy);
  writeFileSync(staged.file, "replacement");
  await staged.dispose();
  assert.equal(readFileSync(staged.file, "utf8"), "replacement");
  assert.deepEqual(readFileSync(copy), bytes);
});

it("retains a replacement after an interrupted update even when the receipt is present", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "stage-"));
  const url = new URL("../dist/updater/feed.js", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { downloadRelease } from ${JSON.stringify(url)};
    await downloadRelease(${JSON.stringify(item)}, new URL("https://example.invalid/"), process.argv[1],
      new AbortController().signal, async (_, __, write) => { await write(Buffer.from("p")); process.exit(23); });
  `, root.path], { encoding: "utf8", timeout: 10000 });
  assert.equal(child.status, 23, child.stderr);
  const [dir] = readdirSync(root.path);
  assert.ok(dir && existsSync(join(root.path, dir, item.sha256 + ".zip")));
  const file = join(root.path, dir, item.sha256 + ".zip");
  renameSync(file, join(root.path, "previous"));
  writeFileSync(file, "replacement");
  await cleanUpdateStaging(root.path);
  assert.equal(readFileSync(file, "utf8"), "replacement");
});

it("refuses to append to same-length replacement bytes or open the original under a different parent", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "part-"));
  const part = await createDownloadPart(join(root.path, "final.txt"));
  const { path } = part;
  writeFileSync(path, "ab");
  const clone = structuredClone(part);
  await removePart(clone);
  await assert.rejects(publishDownload(clone, join(root.path, "copy")), /changed/);
  const handle = await openDownloadPart(clone, 2);
  await handle.close();
  renameSync(path, path + ".old");
  writeFileSync(path, "cd");
  await assert.rejects(openDownloadPart(part, 2), /changed/);
  await removePart(part);
  assert.equal(readFileSync(path, "utf8"), "cd");
  renameSync(path, path + ".saved");
  renameSync(path + ".old", path);
  const dir = dirname(path);
  renameSync(dir, dir + ".old");
  mkdirSync(dir);
  renameSync(join(dir + ".old", "part"), path);
  await assert.rejects(openDownloadPart(part, 2), /changed/);
  await removePart(part);
  assert.equal(readFileSync(path, "utf8"), "ab");
});

it("disposes only the original part after publication, even if cleanup runs late", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "part-"));
  const part = await createDownloadPart(join(root.path, "final.txt"));
  const { path } = part;
  const target = join(root.path, "final.txt");
  writeFileSync(path, "original");
  await publishDownload(part, target);
  renameSync(path, path + ".old");
  writeFileSync(path, "saved later");
  await removePart(part);
  assert.equal(readFileSync(path, "utf8"), "saved later");
  assert.equal(readFileSync(target, "utf8"), "original");
});

it("keeps the original parent for a download staged beyond the legacy Windows path limit", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "long-"));
  const parent = join(root.path, "长文件夹", "a".repeat(120), "b".repeat(120));
  mkdirSync(parent, { recursive: true });
  const target = join(parent, "下载.txt");
  const part = await createDownloadPart(target);
  assert.equal(dirname(dirname(part.path)), parent);
  writeFileSync(part.path, "contents");
  await publishDownload(part, target);
  await removePart(part);
  assert.deepEqual(readdirSync(parent), [basename(target)]);
  assert.equal(readFileSync(target, "utf8"), "contents");
});
