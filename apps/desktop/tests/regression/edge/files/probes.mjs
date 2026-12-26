import * as fs from "node:fs";
import { join, dirname, relative, isAbsolute, parse } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { cleanUpdateStaging, HardenedSqliteStore } from "@open-design/desktop-adapters";
import { download } from "./native.mjs";
export { suggest } from "./native.mjs";
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function check(ok, reason) {
  if (!ok) throw Error(reason);
}
function snapshot(file) {
  const s = fs.lstatSync(file, { bigint: true });
  return [s.dev, s.ino, s.mode, s.size, s.mtimeNs, s.birthtimeNs, s.isFile() && hash(fs.readFileSync(file))].join(
    "/",
  );
}
export async function sandbox(fn) {
  const base = fs.realpathSync(tmpdir());
  const root = fs.mkdtempSync(join(base, "od-edge-"));
  const inside = (p) => {
    const rel = relative(root, p);
    check(rel && !rel.startsWith("..") && !isAbsolute(rel), "outside sandbox");
    return p;
  };
  const marks = new Map();
  function protect(file, bytes = "user") {
    inside(file);
    fs.mkdirSync(dirname(file), { recursive: true });
    inside(join(fs.realpathSync(dirname(file)), "leaf"));
    fs.writeFileSync(file, bytes, { flag: "wx" });
    marks.set(file, snapshot(file));
  }
  try {
    check(dirname(root) === base && fs.realpathSync(root) === root, "unsafe root");
    for (const dir of [
      "",
      "apps",
      "apps/OpenDesign",
      "apps/Open Design",
      "data",
      "data/drafts",
      "downloads",
      "temp",
      "outside",
    ])
      protect(join(root, dir, "keep.txt"));
    const saved = {};
    for (const k of ["TMPDIR", "TMP", "TEMP"]) {
      saved[k] = process.env[k];
      process.env[k] = join(root, "temp");
    }
    try {
      return await fn({ root, protect, inside });
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      for (const [file, before] of marks)
        check(fs.existsSync(file) && snapshot(file) === before, "sentinel changed: " + relative(root, file));
    }
  } finally {
    check(dirname(root) === base && fs.lstatSync(root).isDirectory(), "lost root");
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
export const junction = (target, p) =>
  fs.symlinkSync(target, p, process.platform === "win32" ? "junction" : "dir");
export async function race(kind, s) {
  const { root, protect } = s;
  let part;
  await download(s, join(root, "downloads", "final.txt"), "owned", (p) => {
    part = p;
    const dir = dirname(p);
    if (kind === "swap-parent") {
      protect(join(root, "outside", "part"));
      fs.renameSync(dir, dir + ".moved");
      junction(join(root, "outside"), dir);
    } else if (kind === "swap-file") {
      fs.renameSync(part, part + ".moved");
      protect(part);
    } else protect(join(dir, "saved.txt"));
  });
  check(part, "cleanup interleaving missed");
  if (kind === "saved")
    check(
      part && !fs.existsSync(part) && fs.readFileSync(join(root, "downloads", "final.txt"), "utf8") === "owned",
      "incomplete save",
    );
}
export async function collision({ root, protect, inside }, name, alias) {
  const target = inside(join(root, "downloads", name));
  protect(inside(join(root, "downloads", alias)), "old");
  if (name === alias) {
    const file = parse(target);
    protect(join(file.dir, file.name + " (1)" + file.ext), "older copy");
  }
  const before = fs.readdirSync(dirname(target));
  const results = await Promise.all(["one", "two"].map((data) => download({ root, inside }, target, data)));
  check(results.every(Boolean), "save failed");
  const copies = fs.readdirSync(dirname(target)).filter((n) => !before.includes(n));
  check(
    copies
      .map((n) => fs.readFileSync(join(dirname(target), n), "utf8"))
      .sort()
      .join() === "one,two",
    "copy collision",
  );
}
export async function orphan({ root, protect }, kind) {
  const db = join(root, "data", "shell.sqlite");
  const probe = join(dirname(db), ".od-sqlite-probe-" + hash(db).slice(0, 12) + "-99999999-abcdef12");
  const stage = join(dirname(db), "od-update-ABC123");
  const other = join(root, "outside");
  const zip = "a".repeat(64) + ".zip";
  if (kind === "links") {
    junction(other, probe);
    junction(other, stage);
    protect(join(other, zip));
  } else {
    const p = kind === "probe" ? join(probe, "draft.txt") : join(stage, zip);
    fs.mkdirSync(dirname(p));
    fs.writeFileSync(p, "synthetic");
    await cleanUpdateStaging(dirname(db));
    HardenedSqliteStore.open(db).close();
    return fs.existsSync(p) ? "retained" : "removed";
  }
  await cleanUpdateStaging(dirname(db));
  HardenedSqliteStore.open(db).close();
}
