// Run after build with Electron and a fresh OD_SMOKE_ROOT. Only loopback is reachable.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { writeFileSync, rmSync } from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, dialog, shell } from "electron";
import { requestLogin } from "../dist/login-action.js";
import { studio } from "../dist/studio.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const windows = process.platform === "win32";
let mode, launches = 0;
const notices = [];
const exchange = Promise.withResolvers();
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !url.startsWith("http://127.0.0.1:") }));
  profile.fetch = async url => {
    if (mode === "offline") throw new TypeError("offline");
    if (url.endsWith("/exchange")) {
      if (mode === "slow-exchange") await exchange.promise;
      await profile.cookies.set({ url: studio, name: "om_session", value: "fixture", httpOnly: true, secure: true, path: "/studio" });
      return Response.json({ ok: true, user: { id: "A" }, workspaceId: "W" });
    }
    return Response.json({ authenticated: true, user: { id: "A" }, activeWorkspaceId: "W" });
  };
});
setTimeout(() => { console.error("Timed out", mode); app.exit(1); }, 60000).unref();
app.whenReady().then(async () => {
  const win = new BrowserWindow();
  const tab = new BrowserWindow({ webPreferences: { partition: "browser-fixture" } });
  let page, pending, owner, released;
  const flashes = [];
  const flash = win.flashFrame.bind(win);
  win.flashFrame = on => { flashes.push(on); flash(on); };
  const sibling = new BrowserWindow({ show: false });
  const release = join(app.getPath("userData"), "release");
  shell.openExternal = async raw => {
    launches++;
    if (mode === "minimized") win.minimize();
    else if (mode === "sibling") sibling.show();
    else if (mode !== "normal" && mode !== "covered") win.hide();
    if (mode !== "covered") { tab.show(); tab.focus(); }
    const start = new URL(raw);
    const target = new URL(start.searchParams.get("redirect_uri"));
    if (mode === "cancel" || mode === "timeout") return;
    target.searchParams.set("code", "private-fixture");
    target.searchParams.set("state", start.searchParams.get("state"));
    if (mode === "slow-browser") { pending = target.href; return; }
    page = tab.loadURL(target.href);
  };
  dialog.showMessageBox = async (parent, options) => {
    assert.equal(parent, win);
    notices.push(options.message);
    if (mode === "slow-browser") {
      const dismissed = once(options.signal, "abort");
      page = tab.loadURL(pending);
      await dismissed;
    }
    return { response: 1 };
  };
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = ms => timeout(mode === "timeout" && ms === 300000 ? 150 : ms);
  const modes = ["success", "cancel", "timeout", "offline", "slow-exchange", "slow-browser"];
  if (windows) for (let i = 0; i < 3; i++) modes.push("normal", "minimized", "sibling", "covered");
  for (mode of modes) {
    flashes.length = 0;
    page = undefined;
    notices.length = 0;
    const success = !["cancel", "timeout", "offline"].includes(mode);
    if (mode === "covered") {
      tab.show();
      tab.focus();
      rmSync(release, { force: true });
      owner = spawn("powershell.exe", ["-NoProfile", "-STA", "-File", join(import.meta.dirname, "foreground-owner.ps1")],
        { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
      released = once(owner, "exit");
      const [data] = await once(owner.stdout, "data", { signal: AbortSignal.timeout(8000) });
      assert.equal(data.toString().trim(), "locked");
      assert.ok(!win.isFocused() && !tab.isFocused());
    }
    const attempt = requestLogin(win, false, new AbortController().signal);
    if (windows && (!success || mode === "slow-browser")) {
      // Failure and waiting prompts must wait for a user return to the editor.
      await once(win, "hide");
      if (mode === "offline") await once(tab.webContents, "did-finish-load");
      assert.ok(!win.isFocused() && !notices.length && !flashes.length);
      win.show();
      win.focus();
    }
    if (mode === "slow-exchange") {
      // The callback page must scrub the query before the client can finish.
      await once(tab.webContents, "did-finish-load");
      assert.ok(!new URL(tab.webContents.getURL()).search);
      await delay(3200);
      exchange.resolve();
    }
    const result = await attempt;
    if (mode === "covered") {
      console.log("Locked return", { focused: win.isFocused(), flashes, prompts: notices.length, verified: !!result });
      // Foreground ownership is checked by the native fixture before unlocking.
      const attention = flashes.slice();
      writeFileSync(release, "");
      assert.equal((await released)[0], 0);
      assert.deepEqual(attention, [true]);
      // Re-enter via a real focus transition even when the thread still
      // reports the editor active after the foreground refusal.
      tab.focus();
      win.focus();
    }
    assert.equal(result?.accountId, success ? "A" : undefined);
    if (!win.isFocused()) await once(win, "focus", { signal: AbortSignal.timeout(1500) });
    assert.ok(win.isVisible() && win.isFocused() && !win.isMinimized());
    if (windows) assert.deepEqual(flashes, mode === "covered" ? [true, false] : []);
    if (mode === "sibling") sibling.hide();
    if (mode === "cancel" || mode === "slow-browser") assert.match(notices[0], /Waiting for browser sign-in/);
    else if (mode === "timeout") assert.match(notices[0], /timed out/);
    else if (mode === "offline") assert.match(notices[0], /connection/);
    else assert.deepEqual(notices, []);
    assert.equal(Boolean(page), mode !== "cancel" && mode !== "timeout");
    if (page) {
      await page;
      assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(tab.webContents.getURL()));
      const text = await tab.webContents.executeJavaScript("document.body.innerText");
      assert.ok(!text.includes("private-fixture"));
      assert.match(text, /浏览器验证已完成，请回到 OpenDesign 继续。此页可以关闭。/);
      assert.match(text, /Browser verification is complete. Return to OpenDesign to continue. You can close this page./);
      assert.doesNotMatch(text, /已登录|已换号|signed in|account switched/i);
      assert.equal(await tab.webContents.executeJavaScript("performance.getEntriesByType('resource').length"), 0);
    }
    console.log("PASS browser sign-in, foreground and prompt", mode);
  }
  assert.equal(launches, modes.length);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
