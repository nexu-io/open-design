import { observeDialogs } from "./quit-dialog.mjs";
// Run with Electron after building, OD_SMOKE_ROOT=<empty directory>. No network or OS registration.
import { app, dialog, Menu } from "electron";
import { setImmediate as tick } from "node:timers/promises";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64 } from "../dist/demo.js";
import { armStartup } from "../dist/startup.js";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root);
const early = process.argv.includes("--quit-before-paint");
const safe = process.argv.includes("--safe-test");
const data = join(root, "unified-v1");
mkdirSync(data, { recursive: true });
app.setPath("userData", root);
app.commandLine.appendSwitch("lang", "en-US");
if (safe) for (let i = 0; i < 3; i++) armStartup(data, app.getVersion());
app.setAsDefaultProtocolClient = assert.fail;
const ns = join(root, "Open Design/namespaces/release-stable");
mkdirSync(join(ns, "data/projects/p.demo"), { recursive: true });
writeFileSync(join(ns, "data/app.sqlite"), gunzipSync(Buffer.from(SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64, "base64")));
writeFileSync(join(ns, "data/projects/p.demo/file.txt"), "local");
const requests = [];
app.on("session-created", profile => {
  if (process.argv.includes("--offline-start")) {
    profile.enableNetworkEmulation({ offline: true });
    return;
  }
  profile.webRequest.onBeforeRequest(
    { urls: ["https://*/*", "http://*/*"] }, ({ url }, done) => { requests.push(url); done({ cancel: true }); });
});
const messages = [], errors = [];
dialog.showErrorBox = (_, message) => errors.push(message);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [ns] });
dialog.showSaveDialog = async (_, options) => ({ canceled: false, filePath: join(root, options.defaultPath) });
let finished;
dialog.showMessageBox = async (_, options) => {
  messages.push(options);
  if (options.message === "Export complete") finished(options.detail);
  return { response: options.detail?.includes("p.demo") ? 1 : 0 };
};
app.once("browser-window-created", (_, win) => {
  void (async () => {
    if (early) {
      const { prompts, notices } = observeDialogs();
      const failures = [];
      win.webContents.on("did-fail-load", (_, code, _reason, _url, main) => {
        if (main) failures.push(code);
      });
      const gpu = process.argv.includes("--gpu-crash");
      const renderer = process.argv.includes("--renderer-crash");
      const recovery = process.argv.includes("--recovery-paint");
      const shown = once(win, "ready-to-show");
      let painted = false;
      win.once("ready-to-show", () => {
        painted = true;
        if (!recovery) app.exit(2);
      });
      const count = () => JSON.parse(readFileSync(join(data, "boot-sentinel.json"))).data.crashes;
      const history = count() - 1;
      if (history >= 3) assert.equal(app.isHardwareAccelerationEnabled(), false);
      app.once("quit", (_, code) => {
        assert.equal(code, 0);
        assert.ok(win.isDestroyed());
        assert.equal(notices.length, 0);
        console.log("dialog totals", prompts.length, notices.length, "quit at", Math.round(performance.now()));
        assert.ok(prompts.length <= 1);
        if (process.argv.includes("--offline-start")) assert.ok(failures.some(n => [-105,-106,-109,-137].includes(n)));
        const expected = history + Number(gpu || renderer);
        console.log("boot history", history, "disk", count(), "expected", expected);
        assert.equal(count(), expected);
        console.log(recovery ? "PASS startup history after recovery paint" : "PASS pre-paint quit");
      });
      await tick();
      if (gpu) app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed" });
      if (renderer) {
        assert.equal(painted, false, "the injected crash must precede first paint");
        win.webContents.emit("render-process-gone", {}, { reason: "crashed" });
      }
      if (recovery) {
        console.log("waiting for recovery paint");
        const view = win.webContents;
        if (process.argv.includes("--loading")) {
          do { await once(view, "did-navigate"); } while (!view.getURL().startsWith("data:"));
          assert.ok(view.isLoadingMainFrame());
        } else await shown;
        if (process.argv.includes("--settled")) {
          if (!view.getURL().startsWith("data:")) await once(view, "did-navigate");
          if (view.isLoadingMainFrame()) await once(view, "did-stop-loading");
          assert.ok(view.getURL().startsWith("data:") && !view.isLoadingMainFrame());
        }
        console.log("painted, requesting quit", view.isLoadingMainFrame(), Math.round(performance.now()));
        app.on("before-quit", () => console.log("quit requested"));
        app.on("will-quit", () => console.log("quit approved"));
        win.once("closed", () => console.log("editor closed"));
      }
      return app.quit();
    }
    const view = win.webContents;
    const shown = once(win, "ready-to-show");
    do { await once(view, "did-finish-load"); } while (!view.getURL().startsWith("data:"));
    await shown;
    assert.equal(JSON.parse(readFileSync(join(data, "boot-sentinel.json"))).data.crashes, 0);
    if (safe) {
      assert.equal(app.isHardwareAccelerationEnabled(), false);
      assert.match(await view.executeJavaScript("document.body.innerText"), /Safe mode.*|安全模式/);
      assert.deepEqual(requests, []);
      console.log("PASS safe mode, disabled GPU, healthy reset");
      return app.exit(0);
    }
    if (process.argv.includes("--crash-recovery")) {
      const original = view.getURL();
      const loaded = once(view, "did-finish-load", { signal: AbortSignal.timeout(8000) });
      const gone = once(view, "render-process-gone");
      view.forcefullyCrashRenderer();
      await gone;
      await loaded;
      assert.equal(view.getURL(), original);
      assert.match(await view.executeJavaScript("document.body.innerText"), /Studio is unavailable|暂时无法打开 Studio/);
      console.log("PASS offline renderer rebuilt after a real crash");
      return app.exit(0);
    }
    let focused = 0;
    win.focus = () => focused++;
    const originalURL = view.getURL();
    app.emit("second-instance", {}, ["desktop", "od://studio/project/warm"]);
    app.emit("open-url", { preventDefault() {} }, "opendesign-next://open?project=p");
    assert.equal(focused, 0);
    app.emit("open-url", { preventDefault() {} }, "opendesign-next://open");
    app.emit("second-instance", {}, ["desktop", "--", "opendesign-next://open/"]);
    await tick();
    assert.equal(focused, 1);
    assert.equal(view.getURL(), originalURL);
    assert.equal(errors.length, 0);
    assert.equal(messages.length, 0);
    const items = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? []);
    const click = label => items.find(i => i.label === label).click();
    const before = requests.length;
    assert.ok(!items.some(item => item.label.startsWith("Check for updates")));
    assert.ok(!messages.some(item => /update/i.test(item.message)));
    assert.equal(requests.length, before);
    // Check the synthetic catalog independently so a menu error cannot hide
    // the original adapter error behind the generic export notice.
    const { inspectNamespace } = await import("../dist/legacy.js");
    const catalog = inspectNamespace(ns);
    assert.equal(catalog.projects[0].id, "p.demo");
    catalog.save("p.demo", join(root, "catalog-check.json"));
    for (const [label, name] of [["Export diagnostics", "diagnostics.zip"], ["View or export legacy data", "legacy-project.json"]]) {
      const output = new Promise(resolve => { finished = resolve; });
      click(label);
      const path = await output;
      assert.equal(path, join(root, name));
      const bytes = readFileSync(path);
      if (name.endsWith(".zip")) {
        assert.equal(bytes.readUInt32LE(0), 0x04034b50);
        assert.ok(!bytes.includes(root) && !bytes.includes("p.demo") && !bytes.includes("od://"));
      } else assert.ok(bytes.includes("p.demo"));
    }
    assert.equal(errors.length, 0);
    const original = readFileSync(join(root, "diagnostics.zip"));
    const refused = Promise.withResolvers();
    dialog.showErrorBox = (_, message) => refused.resolve(message);
    click("Export diagnostics");
    assert.match(await refused.promise, /already exists/);
    assert.deepEqual(readFileSync(join(root, "diagnostics.zip")), original);
    console.log("PASS menu, redacted ZIP, legacy export, hidden update entry, focus without navigation or registration");
    app.exit(0);
  })().catch(error => { console.error(error); app.exit(1); });
});
setTimeout(() => { console.error("support smoke timed out", errors); app.exit(1); }, 15000);
await import("../dist/electron.js");
