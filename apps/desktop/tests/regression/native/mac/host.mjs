// Same stock runtime + installed dist boundary as journey/mac/editor.mjs.
// Guest only. Use the loopback Studio translation from journey/mac/editor.mjs.
import { createServer } from "node:http";
import { checkProgress, checkSave, checkDestination, readyPanel, panelBitmap } from "./checks.mjs";
import {
  app,
  BrowserWindow,
  Menu,
  screen,
  nativeImage,
  Notification,
  shell,
  net,
  powerMonitor,
  dialog,
} from "electron";
import { rmSync, realpathSync, mkdirSync, appendFileSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { join, basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const { OD_DIST, OD_JOURNAL, OD_SHOTS, OD_PHASE: phase } = process.env;
const load = (name) => import(pathToFileURL(join(OD_DIST, name + ".js")));
const journal = (row) => appendFileSync(OD_JOURNAL, JSON.stringify(row) + "\n");
const shot = (name) => join(OD_SHOTS, name + ".png");
const art =
  '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="120"><rect width="260" height="120" fill="#cef"/><circle cx="185" cy="44" r="28" fill="orange"/><path d="M0 110L70 32L160 120H0" fill="#276"/></svg>';
const page =
  '<!doctype html><meta charset="utf-8"><style>body{margin:42px;font:20px system-ui;color:#18413a}textarea,img,a{display:block;margin:18px 0}footer{margin-top:3000px;content-visibility:auto}</style><h1>Explore</h1><textarea>Blue landscape</textarea><img alt="Landscape" src="https://open-design.ai/landscape.svg"><a href="https://example.org/">Reference</a><footer class="om-capability-index">More</footer>';
journal({ stage: "module" });
const server = createServer((req, res) => {
  const image = req.url === "/landscape.svg";
  res.writeHead(200, { "Content-Type": image ? "image/svg+xml" : "text/html; charset=utf-8" });
  res.end(image ? art : page);
});
server.listen(0, "127.0.0.1");
const local = () => "http://127.0.0.1:" + server.address().port;
const origin = "https://open-design.ai";
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
app.on("session-created", (profile) => {
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, ({ url }, respond) => {
    if (url === origin + "/landscape.svg") respond({ redirectURL: local() + "/landscape.svg" });
    else respond({ cancel: new URL(url).origin !== local() });
  });
  // Mirror only the fixture origin as in context-menu-smoke. Chromium owns
  // the file transfer and save panel, including cancellation and overwrite.
  profile.prependListener("will-download", (_, item) => {
    if (item.getURL() !== local() + "/landscape.svg" || item.getInitiatorOrigin() !== local()) return;
    item.getURL = () => origin + "/landscape.svg";
    item.getInitiatorOrigin = () => origin;
  });
});
app.on("browser-window-created", (_, window) => {
  const contents = window.webContents;
  const current = contents.getURL.bind(contents);
  const navigate = contents.loadURL.bind(contents);
  contents.getURL = () => current().replace(local(), origin);
  contents.loadURL = (url, ...args) => navigate(url.replace(origin + "/studio/", local() + "/studio/"), ...args);
});
const dir = join(process.cwd(), phase);
if (phase === "gpu") {
  mkdirSync(join(dir, "unified-v1"), { recursive: true });
  writeFileSync(
    join(dir, "unified-v1/preferences.json"),
    JSON.stringify({ minReaderVersion: 1, writerVersion: 1, data: { hardwareAcceleration: false } }),
  );
}
app.setPath("userData", dir);
app.once("ready", () => {
  app.setPath("downloads", dir);
  app.setAccessibilitySupportEnabled(true);
});
process.on("uncaughtException", (error) => fatal(error));
process.on("unhandledRejection", (error) => fatal(error));
const line = (e) => e?.stack?.match(/host\.mjs:(\d+)/)?.[1] ?? "unknown";
function fatal(error) {
  journal({ debug: line(error), kind: error?.code ?? error?.name });
  app.exit(1);
}
const watchdog = setTimeout(() => fatal(Error("boot deadline")), 25000);
// Strip only arguments introduced by this stock Electron wrapper. The
// packaged entry sees no arguments for ordinary launches.
const hostPath = process.argv[1];
if (phase === "single") {
  assert.equal(hostPath, import.meta.filename);
  process.argv.splice(1, 1);
  if (process.argv[1]?.startsWith("--user-data-dir=")) {
    assert.equal(realpathSync(process.argv[1].slice("--user-data-dir=".length)), realpathSync(dir));
    process.argv.splice(1, 1);
  }
}
await load("electron");
journal({ stage: "entry loaded" });
if (process.env.OD_SECOND) setTimeout(() => app.exit(3), 8000);
// Electron waits for the main ESM module to settle before it signals ready.
app.whenReady().then(exercise).catch(fatal);
async function exercise() {
  if (process.env.OD_SECOND) await new Promise(() => {});
  journal({ stage: "ready" });
  class Outcome extends Error {}
  let win;
  async function wait(test, timeout = 6000) {
    const end = Date.now() + timeout;
    do {
      if (await test()) return;
      await delay(120);
    } while (Date.now() < end);
    throw new Outcome(
      "Deadline waiting for host.mjs line " +
        (new Error().stack.split("\n")[2]?.match(/host\.mjs:(\d+)/)?.[1] ?? "unknown"),
    );
  }
  await wait(() => !!(win = BrowserWindow.getAllWindows()[0]), 15000);
  const view = win.webContents;
  const js = (code) => view.executeJavaScript(code);
  await wait(
    () =>
      view.getURL().startsWith("https://") &&
      !view.isLoading() &&
      js("document.querySelector('img')?.naturalWidth===260"),
    15000,
  );
  journal({ stage: "paint" });
  clearTimeout(watchdog);
  app.focus({ steal: true });
  win.focus();
  view.focus();
  await delay(600);
  class Blocked extends Error {}

  function observe(...args) {
    const result = spawnSync("./observer", [String(process.pid), ...args], { encoding: "utf8", timeout: 3500 });
    if (result.status === 77) throw new Blocked("Runner lacks Accessibility permission");
    if (result.status === 78) throw new Blocked("Dock tile or screen capture is unavailable");
    if (result.status === 1) return false;
    assert.equal(result.status, 0);
    return result.stdout.trim() || true;
  }
  // AX queries to our own windows require the AppKit event loop to keep pumping.
  async function ax(...args) {
    return new Promise((resolve, reject) => {
      execFile("./observer", [String(process.pid), ...args], { timeout: 4500 }, (error, stdout) => {
        if (!error) resolve(stdout.trim() || true);
        else if (error.code === 1) resolve(false);
        else if (error.code === 77) reject(new Blocked("Runner lacks Accessibility permission"));
        else if (error.code === 78) reject(new Blocked("Dock tile unavailable"));
        else reject(error);
      });
    });
  }
  async function inspectPanel() {
    const result = await ax("savePanel", phase);
    return result ? JSON.parse(result) : null;
  }
  function capturePanel(panel) {
    if (!panel?.capture || panel.bounds.length !== 4) return false;
    // Raw panel pixels never enter the artifact directory.
    const raw = join(process.cwd(), "private-panel.png");
    try {
      const result = spawnSync("screencapture", ["-x", "-R" + panel.bounds.join(","), raw], { timeout: 2500 });
      if (result.status !== 0) return false;
      const image = nativeImage.createFromPath(raw);
      const { width, height } = image.getSize();
      const pixels = panelBitmap(image.toBitmap(), width, height, panel);
      writeFileSync(shot(phase + "save"), nativeImage.createFromBitmap(pixels, { width, height }).toPNG());
      return true;
    } catch {
      return false;
    } finally {
      rmSync(raw, { force: true });
    }
  }
  const frames = () => JSON.parse(observe("windows"));
  const key = (code, modifier = "none") => observe("key", String(code), modifier);
  async function capture(name) {
    await delay(250);
    const image = await view.capturePage();
    assert(!image.isEmpty() && image.toPNG().length > 1024);
    writeFileSync(shot(name), image.toPNG());
  }
  async function step(name, fn, simulated = false) {
    const start = Date.now();
    journal({ name, start });
    const timer = setTimeout(() => app.exit(2), name.endsWith("save") ? 36000 : 22000);
    try {
      const detail = await fn();
      if (!existsSync(shot(name))) await capture(name);
      journal({ name, simulated, status: "pass", ms: Date.now() - start, detail });
      return true;
    } catch (error) {
      const blocked = error instanceof Blocked;
      journal({
        name,
        simulated,
        status: blocked ? "blocked" : "fail",
        reason: blocked || error instanceof Outcome ? error.message : "Check failed at host.mjs line " + line(error),
        ms: Date.now() - start,
      });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  let popup,
    autoClose = false;
  const show = Menu.prototype.popup;
  Menu.prototype.popup = function (options) {
    popup = this;
    // Ensure a failed AX assertion never leaves AppKit in a modal tracking loop.
    const menu = this;
    setTimeout(
      () => {
        if (popup === menu && !win.isDestroyed()) menu.closePopup(win);
      },
      autoClose ? 120 : 4200,
    );
    return show.call(this, options);
  };
  async function context(selector) {
    popup = undefined;
    const point = await js(
      "(()=>{const r=document.querySelector('" +
        selector +
        "').getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+15)}})()",
    );
    let shown = false;
    view.once("context-menu", () => (shown = true));
    for (const type of ["mouseDown", "mouseUp"])
      view.sendInputEvent({ type, button: "right", ...point, clickCount: 1 });
    await wait(() => shown && popup);
    await delay(autoClose ? 235 : 350);
    assert(!view.isCrashed());
  }
  // Exercise product recovery like studio-recovery-smoke, without changing
  // machine networking or suspending the remote runner.
  if (phase === "network")
    await step(
      "network",
      async () => {
        const online = net.isOnline;
        try {
          await js("document.querySelector('textarea').value='Unsent offline'");
          net.isOnline = () => false;
          await wait(() => win.getChildWindows().some((w) => w.webContents.getURL().startsWith("data:")));
          await capture("network-offline");
        } finally {
          net.isOnline = online;
        }
        await wait(() => !win.getChildWindows().length, 7500);
        assert.equal(await js("document.querySelector('textarea').value"), "Unsent offline");
        return "Simulated offline status showed one recovery panel and restored the same unsent text";
      },
      true,
    );
  if (phase === "recovery") {
    await step(
      "wake",
      async () => {
        view.emit("did-fail-load", {}, -102, "", origin + "/studio/", true);
        await wait(() => view.getURL().startsWith("data:") && !view.isLoading());
        assert.match(await js("document.body.innerText"), /Studio is unavailable/);
        powerMonitor.emit("resume");
        await wait(
          () => view.getURL().startsWith("https:") && !view.isLoading() && js("!!document.querySelector('textarea')"),
        );
        return "Simulated resume after connection refusal reloaded Studio";
      },
      true,
    );
    await step(
      "proxy",
      async () => {
        view.emit("did-fail-load", {}, -130, "", origin + "/studio/", true);
        await wait(() => view.getURL().startsWith("data:") && !view.isLoading());
        assert.match(await js("document.body.innerText"), /Could not connect through the proxy/);
        powerMonitor.emit("resume");
        await delay(600);
        assert(view.getURL().startsWith("data:"));
        return "Simulated proxy failure displayed proxy guidance and was not replayed on resume";
      },
      true,
    );
  }
  if (phase === "agent")
    await step(
      "agent",
      async () => {
        const find = (menu) => menu.items.flatMap((i) => (i.submenu ? find(i.submenu) : [i]));
        const item = find(Menu.getApplicationMenu()).find((i) => i.label === "Connect a local agent");
        assert(item?.enabled);
        let missing;
        const original = dialog.showMessageBox;
        dialog.showMessageBox = async (_, options) => {
          missing = options.detail.includes("Claude Code — Not found") && options.detail.includes("Codex — Not found");
          return { response: 0 };
        };
        try {
          await item.click();
          await wait(() => missing !== undefined);
        } finally {
          dialog.showMessageBox = original;
        }
        if (missing)
          throw new Blocked("Desktop discovery in isolated HOME returned Claude Code and Codex both Not found");
        throw new Blocked("Agent discovery returned a program but no approved offline OAuth fixture is installed");
      },
      true,
    );

  if (phase === "environment") {
    await step("startup", async () => {
      const { loginItem } = await load("login-item");
      const registration = loginItem(app, process.platform, process.execPath);
      assert.equal(registration.set(true), "install");
      throw new Blocked("loginItem.set(true) returned install. The isolated stock host is not an installed bundle");
    });
    await step("displays", async () => {
      const displays = screen.getAllDisplays();
      if (displays.length < 2)
        throw new Blocked("NSScreen reports " + displays.length + " display. A second display is required");
      throw new Blocked("A physical monitor disconnect cannot be triggered on a hosted runner");
    });
  }
  if (phase === "external")
    await step(
      "external",
      async () => {
        let observed,
          requested = false;
        server.on("request", (req) => {
          if (req.url === "/external") requested = true;
        });
        const { openInBrowser } = await load("studio");
        const original = shell.openExternal.bind(shell);
        shell.openExternal = async (url) => {
          observed = url;
          return original(local() + "/external");
        };
        try {
          await openInBrowser(view, "https://example.org/", false);
          assert.equal(observed, "https://example.org/");
          await wait(() => requested, 9000);
          return "External URL dispatch and loopback GET via default browser. Destination substituted";
        } finally {
          shell.openExternal = original;
        }
      },
      true,
    );
  if (phase === "links") {
    const { attachLinks } = await load("deep-links");
    const target = "opendesign-next://open";
    for (const mode of ["cold", "warm"])
      await step(
        mode,
        async () => {
          const editor = new BrowserWindow({ show: false, width: 740, height: 490 });
          try {
            const bind = attachLinks(mode === "cold", "opendesign-next");
            bind(
              { getState: () => ({ boot: {}, session: { phase: "SignedOut" }, quit: { phase: "Idle" } }) },
              editor,
              () => true,
            );
            await editor.loadURL("data:text/html,<textarea>Second draft</textarea>");
            if (mode === "warm") {
              editor.show();
              editor.minimize();
              await wait(() => editor.isMinimized());
              app.emit("open-url", { preventDefault() {} }, target);
            }
            await wait(() => editor.isVisible() && !editor.isMinimized() && editor.isFocused());
            assert.equal(
              await editor.webContents.executeJavaScript("document.querySelector('textarea').value"),
              "Second draft",
            );
            assert.equal(await js("document.querySelector('textarea').value"), "Blue landscape");
            return (
              "Simulated " +
              mode +
              " activation restored the correct editor and both drafts. Internal build omits CFBundleURLTypes"
            );
          } finally {
            editor.destroy();
          }
        },
        true,
      );
  }
  if (phase === "notification") {
    const file = join(dir, "OD-native-landscape.svg");
    writeFileSync(file, art);
    const { attachDownloadFeedback } = await load("download-feedback");
    const feedback = attachDownloadFeedback(win);
    let notice,
      status = "no event",
      delivered = false,
      posted = false;
    const original = Notification.prototype.show;
    Notification.prototype.show = function () {
      notice = this;
      this.once("failed", () => (status = "failed"));
      this.once("show", () => (status = "show"));
      return original.call(this);
    };
    const finish = () => {
      const transfer = feedback.start(feedback.generation);
      transfer.progress(100, 100);
      transfer.finish({ state: "completed", path: file });
    };
    await step("notification", async () => {
      await capture("notification");
      win.minimize();
      await wait(() => !win.isFocused());
      finish();
      await delay(1800);
      posted = !!notice;
      if (!posted)
        throw new Blocked(
          "Notification.isSupported=" + Notification.isSupported() + ", no notification delivered to AppKit",
        );
      delivered = await ax("alert");
      if (!delivered)
        throw new Blocked(
          "Notification.show event=" + status + ", Notification Center AX tree has no matching file alert",
        );
      return "Notification Center shows the synthetic file name";
    });
    await step("permission", async () => {
      if (!(await ax("consent")))
        throw new Blocked(
          "No Electron notification permission prompt in Notification Center AX tree. No consent granted",
        );
      await capture("permission");
      return "System notification request visible, left unanswered";
    });
    await step(
      "return",
      async () => {
        if (!notice || status === "failed")
          throw new Blocked(
            "Notification event " + status + ". Failed alerts are retired before a click can restore the window",
          );
        let focused = false;
        win.once("focus", () => {
          focused = true;
        });
        if (delivered) assert(await ax("openAlert"));
        else notice.emit("click");
        await wait(() => focused && !win.isMinimized() && frames().length >= 1);
        assert.equal(await js("document.querySelector('textarea').value"), "Blue landscape");
        return (delivered ? "System" : "Synthetic") + " click restored original window with draft";
      },
      !delivered,
    );
    await step(
      "reveal",
      async () => {
        if (status === "failed") throw new Blocked("Notification failed before its Finder action became available");
        await delay(1300);
        if (!(await ax("finderFile")))
          throw new Blocked("Finder has no AXSelected file matching OD-native-landscape.svg after notification click");
        assert.equal(readFileSync(file, "utf8"), art);
        return "Finder selected the expected file, exact bytes retained";
      },
      !delivered,
    );
    await step(
      "denied",
      async () => {
        if (!Notification.isSupported()) throw new Blocked("Notification.isSupported returned false");
        if (win.isFocused()) win.minimize();
        await wait(() => !win.isFocused());
        let rejected = false;
        Notification.prototype.show = function () {
          rejected = true;
          this.emit("failed", {}, "fixture denial");
        };
        finish();
        assert(rejected);
        win.restore();
        win.focus();
        await wait(() => !win.isMinimized());
        assert.equal(await js("document.querySelector('textarea').value"), "Blue landscape");
        return "Simulated failed delivery left editor and draft usable";
      },
      true,
    );
    feedback.retireNotices();
    Notification.prototype.show = original;
  }
  if (phase === "dock") {
    // Some candidates ship download feedback before the task feedback module.
    const progress = existsSync(join(OD_DIST, "job-feedback.js"))
      ? (await load("job-feedback")).nativeProgress(win)
      : undefined;
    const { attachDownloadFeedback } = await load("download-feedback");
    const feedback = attachDownloadFeedback(win, progress);
    for (const kind of ["jobs", "downloads"])
      await step(kind, async () => {
        if (kind === "jobs" && !progress)
          throw new Blocked(
            "This bundle has download-feedback.js but no job-feedback.js. No task progress producer is installed",
          );
        const rect = observe("dock");
        const tile = async (suffix) => {
          await delay(900);
          assert.equal(observe("dock"), rect);
          const path = shot(kind + suffix);
          const result = spawnSync("screencapture", ["-x", "-R" + rect, path], { timeout: 3000 });
          if (result.status !== 0) throw new Blocked("Screen capture unavailable");
          return nativeImage.createFromPath(path);
        };
        let transfer;
        function set(n) {
          if (kind === "jobs") return progress.jobs(n < 0 ? [] : [n]);
          if (n < 0) return transfer?.finish({ state: "cancelled" });
          transfer ??= feedback.start(feedback.generation);
          transfer.progress(n * 4096, 4096);
        }
        try {
          const idle = await tile("-idle");
          set(0.25);
          const low = await tile("-25");
          set(0.75);
          const high = await tile("");
          set(-1);
          const cleared = await tile("-clear");
          const { width, height } = idle.getSize();
          checkProgress(...[idle, low, high, cleared].map((i) => i.toBitmap()), width, height);
          return "Dock tile changed at 25%, 75% then cleared";
        } finally {
          set(-1);
        }
      });
  }
  if (phase === "single")
    await step("single", async () => {
      win.minimize();
      await wait(() => !frames().length);
      let second = false;
      app.once("second-instance", () => (second = true));
      const other = spawn(process.execPath, [hostPath, "--user-data-dir=" + dir], {
        stdio: "ignore",
        env: { ...process.env, OD_SECOND: "1" },
      });
      try {
        await wait(() => second && other.exitCode === 0 && frames().length === 1, 12000);
        assert.equal(BrowserWindow.getAllWindows().length, 1);
        assert.equal(await js("document.querySelector('textarea').value"), "Blue landscape");
        return "Second process exited, original window restored";
      } finally {
        if (other.exitCode === null) other.kill();
      }
    });
  if (phase === "dialogs" || phase === "diagnostics") {
    const select = async (path) => {
      // Only synthetic paths in this isolated home. Do not capture a Finder sheet.
      const target = join(dir, path);
      await wait(() => ax("find", "AXSheet", ""));
      assert(await ax("path", dir));
      await delay(1000);
      key(36);
      await delay(1100);
      if (!(await ax("press", "AXButton", path ? "Save" : "Open"))) key(36);
      return target;
    };
    const press = async (title) => {
      // Invoke the product menu command. The resulting native panel and
      // selected path are independently checked through AppKit and disk.
      const lookup = (menu) => menu.items.flatMap((item) => (item.submenu ? lookup(item.submenu) : [item]));
      const item = lookup(Menu.getApplicationMenu()).find((item) => item.label === title);
      assert(item?.enabled);
      item.click();
    };
    if (phase === "dialogs") {
      const open = await step("open", async () => {
        await press("Choose folder…");
        await wait(() => ax("find", "AXSheet", ""));
        return "AppKit directory picker presented";
      });
      await step("folder", async () => {
        if (!open) {
          await ax("find", "AXWindow", "");
          assert.fail("Picker did not open");
        }
        const { options } = await load("native-options");
        await select("");
        await wait(() => options().directory && realpathSync(options().directory) === realpathSync(dir));
        return "Chosen directory persisted";
      });
    } else
      await step("diagnostics", async () => {
        await press("Export diagnostics");
        const file = await select("diagnostics.zip");
        await wait(() => existsSync(file));
        const data = JSON.parse(
          execFileSync("unzip", ["-p", file, "diagnostics.json"], { encoding: "utf8", timeout: 2000 }),
        );
        assert(Object.keys(data).length && !JSON.stringify(data).includes(dir));
        key(36);
        return "Exported parseable diagnostics.json in ZIP";
      });
  }
  if (phase === "gpu")
    await step("acceleration", async () => {
      assert.equal(app.isHardwareAccelerationEnabled(), false);
      const status = app.getGPUFeatureStatus();
      assert.match(status.gpu_compositing, /disabled|software/);
      assert(frames().length);
      return "Persisted off preference, GPU compositing disabled";
    });
  if (phase === "theme")
    await step("theme", async () => {
      const script = (statement) =>
        execFileSync(
          "osascript",
          ["-e", 'tell application "System Events" to tell appearance preferences to ' + statement],
          { stdio: "pipe", timeout: 3500, encoding: "utf8" },
        ).trim();
      // Do not request Automation permission. Only operate on pre-authorized runners.
      if (!observe("automation")) throw new Blocked("No pre-authorized System Events access");
      const initial = script("get dark mode") === "true";
      try {
        for (const dark of [!initial, initial]) {
          script("set dark mode to " + dark);
          await wait(() => win.getBackgroundColor().toLowerCase() === (dark ? "#0c0d0e" : "#f4f4f4"));
          assert.equal(script("get dark mode"), String(dark));
          await capture(dark ? "theme-dark" : "theme-light");
        }
      } finally {
        script("set dark mode to " + initial);
      }
    });

  if (phase === "windows") {
    win.setBounds({ x: 40, y: 65, width: 740, height: 495 });
    await delay(700);
    const original = frames()[0];
    await step("minimize", async () => {
      assert(original);
      win.minimize();
      await wait(() => win.isMinimized() && !frames().length);
      win.restore();
      await wait(() => !win.isMinimized() && frames().length === 1);
      return "WindowServer hidden then restored";
    });
    await step("maximize", async () => {
      win.maximize();
      await wait(() => win.isMaximized() && frames()[0]?.Width > original.Width);
      await capture("maximize");
      win.unmaximize();
      await wait(() => !win.isMaximized());
    });
  }
  if (phase === "space") {
    // Start with explicitly normal bounds, even on desktops whose initial
    // 1200 x 800 window occupies the whole visible work area.
    if (win.isMaximized()) win.unmaximize();
    await delay(500);
    win.setBounds({ x: 40, y: 65, width: 740, height: 495 });
    await delay(900);
    const original = frames()[0];
    await step("fullscreen", async () => {
      const bounds = screen.getPrimaryDisplay().bounds;
      win.setFullScreen(true);
      await wait(
        () => win.isFullScreen() && frames().some((f) => f.Width === bounds.width && f.Height === bounds.height),
      );
      await delay(700);
      await capture("fullscreen");
      win.setFullScreen(false);
      await wait(() => !win.isFullScreen() && frames().some((f) => f.Width < bounds.width || f.Height < bounds.height));
      return "WindowServer entered and left a display-sized Space";
    });
    await step("restore", async () => {
      await delay(900);
      const state = JSON.parse(readFileSync(join(dir, "unified-v1/window-state.json"))).data;
      assert.equal(state.fullscreen, false);
      if (state.bounds.width !== original.Width || frames()[0]?.Width !== original.Width)
        throw new Outcome(
          "Exit from full screen changed width from " +
            original.Width +
            " to " +
            frames()[0]?.Width +
            ", persisted=" +
            state.bounds.width +
            ", maximized=" +
            state.maximized,
        );
      assert.equal(state.bounds.width, original.Width);
      assert.equal(state.bounds.height, original.Height);
      assert.equal(frames()[0].X, state.bounds.x);
      return "On-disk normal bounds match WindowServer after leaving Space";
    });
  }
  if (phase === "controls") {
    await step("tree", async () => assert((await ax("find", "AXWebArea", "")) && (await ax("find", "AXTextArea", ""))));
    await step("language", async () => {
      const zh =
        execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf8" })
          .split('"')[1]
          ?.startsWith("zh") ?? false;
      assert(await ax("find", "AXMenuBarItem", zh ? "文件" : "File"));
    });
    await step("menu", async () => assert(await ax("find", "AXMenuItem", "Close Window")));
    await step("shortcut", async () => {
      const zoom = view.getZoomLevel();
      key(24, "cmd");
      await wait(() => view.getZoomLevel() > zoom);
      await capture("shortcut");
      key(29, "cmd");
      await wait(() => Math.abs(view.getZoomLevel() - zoom) < 0.0001);
    });
    await step("about", async () => {
      const count = frames().length;
      assert(await ax("press", "AXMenuItem", "About OpenDesign"));
      await wait(() => frames().length > count);
      await delay(500);
      key(13, "cmd");
      await wait(() => frames().length === count);
    });
  }
  if (phase === "pasteboard") {
    await step("copyText", async () => {
      await js("document.querySelector('textarea').select()");
      view.copy();
      await wait(() => execFileSync("pbpaste", { encoding: "utf8" }) === "Blue landscape");
      return "NSPasteboard text matches selection";
    });
    await step("copyImage", async () => {
      const [x, y] = await js(
        "(()=>{const r=document.querySelector('img').getBoundingClientRect();return [Math.round(r.x+12),Math.round(r.y+12)]})()",
      );
      view.copyImageAt(x, y);
      let image;
      try {
        await wait(() => (image = observe("image")) === "260 120");
      } catch {
        throw new Outcome("NSPasteboard image expected 260 x 120, read " + image);
      }
      return "NSPasteboard image dimensions 260 x 120";
    });
  }
  if (phase === "context") {
    for (const [name, selector, label] of [
      ["text", "textarea", "Select All"],
      ["link", "a", "Copy Link"],
      ["image", "img", "Copy Image"],
    ]) {
      await step(name, async () => {
        await ax("find", "AXWindow", "");
        try {
          await context(selector);
          assert(await ax("find", "AXMenuItem", label));
        } finally {
          popup?.closePopup(win);
        }
      });
    }
  }
  if (/^(before|after)/.test(phase)) {
    const menuName = phase.replace(/(\d)$/, "Menu$1");
    const ok = await step(menuName, async () => {
      assert(app.isAccessibilitySupportEnabled());
      await capture(menuName);
      autoClose = true;
      for (let n = 1; n <= 7; n++) {
        await context("img");
        assert(popup.items.some((i) => i.label === "Save Image As…" && i.enabled));
        assert.equal(await js("document.querySelector('textarea').value"), "Blue landscape");
        journal({ stage: "right-click " + n });
      }
      assert(frames().length > 0);
      return "Ordinary offline menu check, 7/7 native image menus dismissed, draft intact";
    });
    if (ok) {
      const scripted = phase.endsWith("3");
      await step(
        phase + "save",
        async () => {
          let state = "no download",
            file;
          const target = join(dir, "scripted.svg");
          view.session.once("will-download", (event, item) => {
            state = event.defaultPrevented ? "rejected" : "admitted";
            progress(stage);
            if (event.defaultPrevented) return;
            if (scripted) item.setSavePath(target);
            item.once("done", (_, result) => {
              state = result;
              progress(stage);
              if (result === "completed") file = item.getSavePath();
            });
          });
          let stage, panel, captured = false;
          const info = () => panel
            ? panel.kind + ", Where=" + panel.directory + ", name=" + panel.filename + ", enabled=" + panel.enabled
            : "no panel observed";
          function progress(value) {
            stage = value;
            journal({ stage: stage + ", state=" + state + ", " + info() });
          }
          try {
            progress("opening image menu");
            autoClose = false;
            await context("img");
            progress("selecting Save Image As");
            if (scripted) {
              popup.closePopup(win);
              popup.items.find((i) => i.label === "Save Image As…").click();
            } else {
              await wait(() => ax("press", "AXMenuItem", "Save Image As…"), 3200);
            }
            progress("waiting for will-download");
            await wait(() => state !== "no download");
            if (state === "rejected") throw new Outcome("Download was rejected before any Save panel");
            if (!scripted) {
              progress("waiting for stable Save panel");
              let previous;
              await wait(async () => {
                const current = await inspectPanel();
                if (current && (!panel || panel.directory !== current.directory ||
                    panel.filename !== current.filename || panel.enabled !== current.enabled)) {
                  panel = current;
                  progress("waiting for stable Save panel");
                }
                const ready = readyPanel(previous, current, phase);
                previous = current;
                if (ready) panel = current;
                return ready;
              });
              progress("capturing ready panel");
              captured = capturePanel(panel);
              progress("pressing Save via AX");
              assert(await ax("pressSave", phase, panel.filename));
              progress("waiting for Save panel to close");
              await wait(async () => !(await inspectPanel()));
            }
            progress("waiting for Chromium completion");
            await wait(() => !!file || ["cancelled", "interrupted"].includes(state));
            assert.equal(state, "completed");
            progress("checking actual destination");
            const actual = realpathSync(file);
            assert.equal(dirname(actual), realpathSync(dir));
            if (scripted) assert.equal(actual, realpathSync(target));
            else checkDestination(panel, basename(dirname(actual)), basename(actual));
            progress("checking saved bytes and draft");
            checkSave(readFileSync(actual, "utf8"), art, await js("document.querySelector('textarea').value"));
            if (!scripted && !captured) throw new Blocked("Native Save panel screenshot unavailable");
            return (scripted ? "Scripted destination" : "Native " + info()) +
              ", saved=" + phase + "/" + basename(actual) + ", exact SVG and draft retained";
          } catch (error) {
            if (!scripted) {
              const current = await inspectPanel().catch(() => null);
              if (current) {
                panel = current;
                captured = capturePanel(current) || captured;
              }
            }
            const detail = stage + ", state=" + state + ", " + info() + ", panel screenshot=" + captured;
            if (error instanceof Blocked) throw new Blocked(error.message + ", " + detail);
            throw new Outcome("Save Image As stopped at " + detail);
          } finally {
            popup?.closePopup(win);
          }
        },
        scripted,
      );
    }
  }
  if (phase === "crash")
    await step("crash", async () => {
      await js("document.querySelector('textarea').select()");
      await view.insertText("Draft before crash");
      assert.equal(await js("document.querySelector('textarea').value"), "Draft before crash");
      await capture("crash-before");
      view.forcefullyCrashRenderer();
      await wait(() => view.getURL().startsWith("data:") && !view.isLoading());
      await capture("crash-recovery");
      let clicks = 0,
        loading = false;
      view.on("will-navigate", (e) => {
        if (e.url === origin + "/studio/") {
          clicks++;
          loading = view.isLoadingMainFrame();
        }
      });
      const point = await js(
        "(()=>{const r=document.querySelector('a').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()",
      );
      for (const type of ["mouseDown", "mouseUp"])
        view.sendInputEvent({ type, button: "left", ...point, clickCount: 1 });
      try {
        await wait(
          () => view.getURL().startsWith("https:") && !view.isLoading() && js("!!document.querySelector('textarea')"),
        );
      } catch {
        throw new Outcome(
          "Recovery did not return to an editable document. clicks=" + clicks + ", loadingAtClick=" + loading,
        );
      }
      assert.equal(clicks, 1);
      const retained = await js("document.querySelector('textarea').value.includes('Draft before crash')");
      await js("document.querySelector('textarea').focus()");
      await view.insertText("Recovered ");
      assert.match(await js("document.querySelector('textarea').value"), /Recovered/);
      assert(frames().length);
      return (
        "Renderer terminated. One retry click restored editable Studio. loadingAtClick=" +
        loading +
        ", unsent draft retained=" +
        retained
      );
    });
  if (phase === "close" || phase === "quit") {
    await step(phase, async () => {
      await capture(phase);
      app.once("will-quit", () => journal({ stage: "will-quit" }));
      win.once("closed", () => journal({ stage: "closed" }));
      if (phase === "quit") {
        app.once("quit", (_, code) => {
          if (code === 0 && BrowserWindow.getAllWindows().length === 0) journal({ stage: "PASS quit" });
        });
        app.quit();
      }
      else win.close();
      await wait(() => !frames().length);
      await delay(2000);
      assert.equal(phase, "close");
      assert.deepEqual(BrowserWindow.getAllWindows(), [win]);
      assert(!win.isVisible() && !view.isDestroyed());
    });
    if (phase === "close")
      await step("reopen", async () => {
        assert(await ax("reopen"));
        await wait(() => frames().length === 1);
        assert.deepEqual(BrowserWindow.getAllWindows(), [win]);
        assert(win.isVisible() && win.webContents === view);
        const image = await win.webContents.capturePage();
        assert(!image.isEmpty());
        writeFileSync(shot("reopen"), image.toPNG());
      });
  }
  if (popup && !win.isDestroyed()) popup.closePopup(win);
  app.exit(0);
}
