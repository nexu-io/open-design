// Run after build with Electron and a fresh OD_SMOKE_ROOT. Only loopback is reachable.
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, dialog, shell } from "electron";
import { requestLogin } from "../dist/login-action.js";
import { studio } from "../dist/studio.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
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
setTimeout(() => { console.error("Timed out", mode); app.exit(1); }, 25000).unref();
app.whenReady().then(async () => {
  const win = new BrowserWindow();
  const tab = new BrowserWindow({ webPreferences: { partition: "browser-fixture" } });
  let page, pending;
  shell.openExternal = async raw => {
    launches++;
    win.hide();
    tab.show();
    tab.focus();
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
  for (mode of ["success", "cancel", "timeout", "offline", "slow-exchange", "slow-browser"]) {
    page = undefined;
    notices.length = 0;
    const attempt = requestLogin(win, false, new AbortController().signal);
    if (mode === "slow-exchange") {
      // The callback page must scrub the query before the client can finish.
      await once(tab.webContents, "did-finish-load");
      assert.ok(!new URL(tab.webContents.getURL()).search);
      await delay(3200);
      exchange.resolve();
    }
    const result = await attempt;
    const success = ["success", "slow-exchange", "slow-browser"].includes(mode);
    assert.equal(result?.accountId, success ? "A" : undefined);
    // Focus is acknowledged asynchronously by the window manager. Never focus it from the test.
    for (let i = 0; i < 200 && !(win.isVisible() && win.isFocused()); i++) await delay(10);
    assert.ok(win.isVisible() && win.isFocused());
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
  assert.equal(launches, 6);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
