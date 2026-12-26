import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { openSync, closeSync, fstatSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { checkUpdateLocation, stageUpdate, UpdateLocationError, updateFailureKind } from "@open-design/desktop-adapters";
import { loopback } from "../../../update-source.mjs";
import { signed, locations } from "./plan.mjs";
import { inside } from "./sandbox.mjs";
import { next, target, copyCheck } from "./staging.mjs";

function blocked(message) { throw Object.assign(Error(message), { blocked: true }); }
const exec = (tool, args, options = {}) => execFileSync(tool, args, {
  timeout: 120000, killSignal: "SIGKILL", encoding: "utf8", stdio: "pipe", ...options,
}).trim();
const executable = path => join(path, "Contents/MacOS/OpenDesign");
const pkg = path => join(path, "Contents/Resources/app");
const read = file => readFileSync(file, "utf8");
export const version = path => JSON.parse(read(join(pkg(path), "package.json"))).version;
const name = "OpenDesign.app";

async function mounted(box, image, ro, fn) {
  const path = join(box.root, ro ? "source" : "volume");
  assert(!existsSync(path));
  exec("hdiutil", ["attach", ...(ro ? ["-readonly"] : []), "-nobrowse", "-noautoopen", "-mountpoint", path, realpathSync(image)]);
  box.mounts.add(path);
  try { return await fn(inside(box.root, path)); }
  finally {
    exec("hdiutil", ["detach", path]);
    box.mounts.delete(path);
  }
}
async function volume(box, action, fn) {
  if (!["case-sensitive", "image", "full"].includes(action)) return fn(box.apps);
  const image = join(box.root, "test.dmg");
  exec("hdiutil", ["create", "-size", action === "full" ? "256m" : "3g", "-fs",
    action === "case-sensitive" ? "APFSX" : "APFS", "-volname", "Edge", image]);
  return mounted(box, image, false, async path => {
    if (action === "case-sensitive") {
      mkdirSync(join(path, "Case"));
      mkdirSync(join(path, "case"));
    }
    if (action !== "full") return fn(path);
    const server = await loopback(Buffer.from("low space"), next);
    try {
      const stage = dir => stageUpdate(server.source, target, dir, AbortSignal.timeout(15000), () => true);
      await assert.rejects(stage(path), e => updateFailureKind(e) === "disk");
      copyCheck("disk", box.root);
      const retry = await stage(box.data);
      assert.equal(read(retry.file), "low space");
      await retry.dispose();
      return "小容量映像触发磁盘不足提示文案，换到可用卷重试字节正确。";
    } finally { server.close(); }
  });
}

export async function native(action, box) {
  assert(realpathSync(box.root) === box.root && box.root.startsWith(realpathSync(tmpdir()) + "/od-edge-"));
  assert(process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_ENVIRONMENT === "github-hosted");
  const { root, home, downloads, temp, data, verify } = box;
  if (action === "invalid") {
    assert.throws(() => mkdirSync(join(home, "illegal\0name")), { code: "ERR_INVALID_ARG_VALUE" });
    assert.throws(() => mkdirSync(join(home, "a".repeat(256))), { code: "ENAMETOOLONG" });
    assert.throws(() => mkdirSync(join(home, "missing/child")), { code: "ENOENT" });
    return "NUL、超长单段和缺少中间目录分别被系统拒绝，哨兵未变。";
  }
  if (action === "dialog") {
    if (!process.env.OD_MAC_ELECTRON) blocked("Missing stock Electron for the native sheet.");
    const logs = exec(process.env.OD_MAC_ELECTRON, [join(import.meta.dirname, "dialog.mjs")], {
      cwd: home, timeout: 30000, env: { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: root, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    });
    assert(logs.includes("OD_DIALOG_OK"));
    return "本地更新源只收到清单请求，错误位置触发原生弹窗，正文说明移到应用程序且不含路径。";
  }
  if (locations.includes(action)) {
    const kind = action.slice(5);
    return volume(box, action === "full" ? action : kind, async dir => {
      if (kind === "downloads") dir = downloads;
      if (kind === "translocation-path") dir = join(home, "AppTranslocation/id/d");
      const bundle = join(dir, kind === "rename" ? "改名.app" : name);
      mkdirSync(bundle, { recursive: true });
      inside(root, bundle);
      if (kind === "no-write") chmodSync(dir, 0o500);
      try {
        const check = checkUpdateLocation(target, executable(bundle), () => downloads, AbortSignal.timeout(15000));
        if (kind === "home") await check;
        else await assert.rejects(check, UpdateLocationError);
      } finally { if (kind === "no-write") chmodSync(dir, 0o700); }
      return "真实文件系统位置预检符合预期，旧版与用户文件未变。";
    });
  }
  const helpers = new URL("../../journey/mac/checks.mjs", import.meta.url);
  if (!existsSync(helpers)) blocked("Integrate journey/mac checks from regress-mac.");
  const { checkIdentity, checkProfile, checkDigest } = await import(helpers);
  const pair = signed.includes(action);
  const dmg = pair ? process.env.OD_MAC_BETA2_DMG : process.env.OD_MAC_DMG;
  let guest;
  function launch(path, interrupt = false) {
    const info = JSON.parse(read(join(pkg(path), "package.json")));
    const reviewed = read(new URL("../../../../../../packaging/internal/internal.mjs", import.meta.url));
    const beta = reviewed.replace(/const notice = process\.platform[^;]+;/, "const notice = '测试版 · Beta';");
    if (info.name !== "opendesign-next-test" || info.main !== "internal.mjs" ||
        ![reviewed, beta].includes(read(join(pkg(path), "internal.mjs")))) blocked("Unreviewed offline entry.");
    checkIdentity(exec("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", join(path, "Contents/Info.plist")]));
    exec("codesign", ["--verify", "--deep", "--strict", path]);
    const png = join(home, guest ? "restart.png" : "installed.png");
    if (existsSync(png)) renameSync(png, join(temp, "prior.png"));
    const result = spawnSync(executable(path), ["--internal-install-smoke", ...(guest ? ["--smoke-restart"] : [])],
      { cwd: home, env: { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: root, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
        encoding: "utf8", timeout: interrupt ? 150 : 90000, killSignal: "SIGKILL" });
    if (interrupt) {
      if (result.signal !== "SIGKILL") blocked("Restart did not reach the interruption point.");
      return;
    }
    assert.equal(result.status, 0);
    assert(![result.stdout, result.stderr].some(line => line.includes(root)));
    assert(readFileSync(png).length > 1024);
    guest = checkProfile(JSON.parse(read(join(data, "studio-profiles.json"))).data, guest);
    verify();
  }

  return volume(box, action, async folder => {
    if (pair) checkDigest(readFileSync(dmg), process.env.OD_MAC_BETA2_SHA256);
    if (action === "system") folder = "/Applications";
    if (action === "downloads") folder = downloads;
    if (action === "translocation-path") {
      folder = join(home, "AppTranslocation/id/d");
      mkdirSync(folder, { recursive: true });
    }
    const app = join(folder, action === "rename" ? "新名称 🌕.app" : name);
    let owned;
    const remove = () => {
      assert(owned && lstatSync(app).ino === owned.ino && lstatSync(app).dev === owned.dev);
      assert.equal(realpathSync(app), app);
      if (action !== "system") inside(root, app);
      rmSync(app, { recursive: true });
      owned = undefined;
      assert(!existsSync(app));
    };
    const location = path => checkUpdateLocation(target, executable(path), () => downloads, AbortSignal.timeout(15000));
    async function rejected(path) {
      await assert.rejects(location(path), UpdateLocationError);

      verify();
    }
    try {
      await mounted(box, dmg, true, async path => {
        const src = inside(root, join(path, name));
        assert.equal(realpathSync(src), src);
        if (["dmg", "read-only"].includes(action)) {
          launch(src);
          await rejected(src);
          launch(src);
          return;
        }
        if (action !== "system") inside(root, folder);
        else if (realpathSync(folder) !== folder || existsSync(app)) blocked("Default installation occupied or redirected.");
        function copy() {
          mkdirSync(app);
          owned = lstatSync(app);
          exec("ditto", [src, app]);
          assert.equal(version(app), version(src));
        }
        copy();
        if (action === "busy") {
          const fd = openSync(executable(app), "r");
          try {
            const original = fstatSync(fd);
            renameSync(app, join(root, "still-open.app"));
            copy();
            assert.notEqual(lstatSync(executable(app)).ino, original.ino);
            assert.equal(fstatSync(fd).size, original.size);
          } finally { closeSync(fd); }
        }
        if (action === "overwrite" || action === "reinstall") {
          launch(app);
          if (action === "reinstall") remove();
          else renameSync(app, join(root, "previous.app"));
          verify();
          copy();
        }
        if (action === "two-copies") exec("ditto", [src, join(temp, name)]);
      });
      if (["dmg", "read-only"].includes(action)) return "只读映像两次启动成功，拒绝原地更新，访客分区和哨兵保持不变。";
      launch(app);
      if (pair) {
        const { exercise } = await import("./signed.mjs");
        await exercise(action, box, app, launch);
      } else {
        if (action === "no-write") chmodSync(folder, 0o500);
        try {
          if (["image","case-sensitive","rename","translocation-path","downloads","no-write"].includes(action)) await rejected(app);
          else await location(app);
        } finally { if (action === "no-write") chmodSync(folder, 0o700); }
        launch(app);
      }
      return "启动和重启均取得窗口及相同访客分区，更新位置策略或签名替换结果正确，旧版与用户文件保持不变。";
    } finally { if (action === "system" && owned) remove(); }
  });
}
