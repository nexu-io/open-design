// Electron, isolated userData, local documents with simulated committed origins.
import { app, BrowserWindow, dialog, nativeTheme, session } from "electron";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { desktopOptions } from "@open-design/desktop-adapters";
import { guardClose } from "../dist/close.js";
import { attachWindowTheme } from "../dist/window-theme.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT + "/profile");
app.whenReady().then(async () => {
  try {
    nativeTheme.themeSource = "light";
    const profile = session.fromPartition("theme");
    const page = 'data:text/html,<meta name="theme-color" content="%230c0d0e"><body>Studio</body>';
    const win = new BrowserWindow({ show: true, webPreferences: { session: profile } });
    const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
    desktopOptions(process.env.OD_SMOKE_ROOT).save({ confirmQuit: true });
    guardClose(win, runtime, assert.fail);
    const source = nativeTheme.themeSource;
    const count = nativeTheme.listenerCount("updated");
    const fallback = nativeTheme.shouldUseDarkColors ? "#0c0d0e" : "#f4f4f4";
    const paints = [];
    const paint = win.setBackgroundColor.bind(win);
    win.setBackgroundColor = color => { paints.push(color); paint(color); };
    attachWindowTheme(win);
    const view = win.webContents;
    async function expect(color) {
      await delay(650);
      assert.equal(win.getBackgroundColor().toLowerCase(), color);
    }
    // Keep Chromium's actual meta events. Substitute only the trusted commit.
    const getURL = view.getURL.bind(view);
    view.getURL = () => "https://open-design.ai/studio/";
    view.once("dom-ready", () => view.emit("did-navigate", {}, view.getURL(), 200));
    await win.loadURL(page);
    await expect("#0c0d0e");
    let probed = false, cancelled = false;
    view.on("did-start-navigation", event => { if (event.url.startsWith("od-close:")) probed = true; });
    dialog.showMessageBoxSync = (_, options) => { cancelled = options.message.includes("OpenDesign"); return 0; };
    win.close();
    await delay(650);
    assert.ok(probed && cancelled);
    assert.equal(runtime.getState().quit.phase, "Idle");
    await expect("#0c0d0e");
    await view.executeJavaScript("document.querySelector('meta').content = '#f4f4f4'");
    await expect("#f4f4f4");
    const before = paints.length;
    for (let i = 0; i < 99; i++) view.emit("did-change-theme-color", {}, i % 2 ? "#f4f4f4" : "#0c0d0e");
    await expect("#0c0d0e");
    assert.ok(paints.length - before <= 2);
    view.emit("did-change-theme-color", {}, "#ee1234");
    await expect(fallback);
    view.getURL = getURL;
    await win.loadURL("data:text/html,login");
    view.emit("did-change-theme-color", {}, fallback === "#f4f4f4" ? "#0c0d0e" : "#f4f4f4");
    await expect(fallback);
    assert.equal(nativeTheme.themeSource, source);
    win.destroy();
    runtime.appScope.dispose();
    assert.equal(nativeTheme.listenerCount("updated"), count);
    console.log("PASS Studio theme, cancelled 204 close probe, burst, unknown color, auth navigation and listener cleanup");
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
