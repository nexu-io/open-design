import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, linkSync, symlinkSync, lstatSync, realpathSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname, sep } from "node:path";
import { tmpdir } from "node:os";
import { components, isolated } from "./plan.mjs";

export function inside(root, path) {
  assert(path.startsWith(root + sep) && realpathSync(path).startsWith(root + sep), "outside sandbox");
  return path;
}
export function snapshot(path) {
  const { mode, uid, gid, dev, ino, mtimeNs, ctimeNs, nlink } = lstatSync(path, { bigint: true });
  return { mode, uid, gid, dev, ino, mtimeNs, ctimeNs, nlink,
    hash: createHash("sha256").update(readFileSync(path)).digest("hex") };
}
export async function sandbox(parts, execute, action = "") {
  const base = realpathSync(tmpdir());
  const root = mkdtempSync(join(base, "od-edge-"));
  const identity = lstatSync(root);
  const mounts = new Set();
  try {
    const separate = isolated.includes(action);
    const path = (...args) => join(root, ...args, ...parts.map(k => components[k]));
    const home = separate ? (action === "only-home" ? path("home") : join(root, "home")) : path("用户 目录");
    const cwd = separate ? (action === "only-cwd" ? path("work") : join(root, "work")) : home;
    const apps = separate ? (action === "only-install" ? path("apps") : join(root, "apps")) : join(home, "Applications");
    const data = join(cwd, "smoke-profile/unified-v1");
    const downloads = join(home, "Downloads"), temp = join(separate ? root : home, "tmp");
    const outside = join(root, "outside"), legacy = join(home, "Library/Application Support/Open Design");
    const folders = [cwd, apps, data, downloads, temp, legacy, join(apps, "Open Design.app"),
      join(home, "old/OpenDesign.app"), outside, join(data, "drafts")];
    const files = [];
    for (const path of new Set([...folders, ...folders.map(dirname), root])) {
      mkdirSync(path, { recursive: true });
      if (path !== root) inside(root, path);
      const file = join(path, "untouched.txt");
      writeFileSync(file, "未发送 / " + files.length, { flag: "wx" });
      files.push(file);
    }
    const collision = join(downloads, "report.zip");
    linkSync(join(outside, "untouched.txt"), collision);
    files.push(collision);
    symlinkSync(outside, join(data, "od-update-Ab1234"));
    symlinkSync(outside, join(downloads, "alias"));
    const before = files.map(snapshot);
    const verify = () => {
      try { assert.deepEqual(files.map(snapshot), before); }
      catch { throw Error("sentinel changed"); }
    };
    try { return await execute({ mounts, root, cwd, home, apps, data, downloads, temp, collision, verify, outside }); }
    finally { verify(); }
  } finally {
    assert.equal(mounts.size, 0, "Refuse cleanup with attached volume");
    assert.equal(dirname(root), base);
    assert.equal(realpathSync(root), root);
    assert.equal(lstatSync(root).ino, identity.ino);
    rmSync(root, { recursive: true, force: true });
  }
}
