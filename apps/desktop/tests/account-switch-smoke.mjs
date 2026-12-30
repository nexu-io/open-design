// Exercise the real menu, callback server, persistent Chromium sessions and window lifecycle.
// Local browser and Studio substitutes, dialog choices and controlled storage delays or failures.
import { app, BrowserWindow, dialog, Menu, shell } from "electron";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { deriveAccountKey } from "@open-design/desktop-adapters";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { armStartup } from "../dist/startup.js";
import { registerHooks } from "node:module";
import { get } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const mode = process.argv.at(-1);
// Exercise the shipping default unless explicitly testing the rollback path.
const browser = mode !== "window-close" && !process.argv.includes("--embedded");
if (!browser) {
  const module = new URL("../dist/login-window.js", import.meta.url);
  const source = `export * from "${module.href}"; export const useSystemBrowser = false;`;
  registerHooks({
    resolve(name, context, next) {
      if (name === "./login-window.js" && context.parentURL?.endsWith("/login-action.js")) {
        return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
      }
      return next(name, context);
    },
  });
}
const pending = mode === "pending" || mode === "resume";
const studio = "https://open-design.ai/studio/";
const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.commandLine.appendSwitch("lang", "en-US");
const safe = mode === "safe-switch" || mode === "cold-safe";
const data = join(root, "unified-v1");
const fixture = "od-fixture://local/";
const reauth = mode === "reauth";
const cold = mode.startsWith("cold-");
const ownerQuit = mode === "owner-quit";
const routed = [];
if (cold) app.once("will-finish-launching", () => app.emit("open-url", { preventDefault() {} }, "opendesign-next://open"));
if (reauth || ownerQuit || (cold && mode !== "cold-guest")) {
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "studio-profiles.json"), JSON.stringify({
    minReaderVersion: 1, writerVersion: 1,
    data: { guest: randomUUID(), owner: deriveAccountKey("A"), active: ownerQuit ? null : "A" },
  }));
}
if (ownerQuit) armStartup(data, app.getVersion());
if (safe) for (let i = 0; i < 3; i++) armStartup(data, app.getVersion());
const exit = app.exit.bind(app);
const pages = [];
let readyPage = Promise.withResolvers();
const decision = Promise.withResolvers();
setTimeout(() => {
  console.error("Timed out waiting for", mode === "kill-before-commit" ? "SIGKILL before cookie commit" : mode);
  exit(1);
}, 20000);
app.on("browser-window-created", (_, win) => {
  if (win.getParentWindow()) {
    assert.ok(!browser);
    const view = win.webContents;
    assert.ok(!view.session.storagePath);
    // Supply navigation events locally, leaving the real session, cookies,
    // child window and editor lifecycle in place.
    win.loadURL = async url => {
      assert.equal(url, studio + "auth/login");
      launches++;
      launched.resolve();
      if (mode === "window-close" || (mode === "timeout" && launches === 1)) return;
      view.emit("did-navigate", {}, "https://open-design.ai/cloud/login", 200);
      view.emit("will-redirect", { isMainFrame: true, url: studio + "auth/callback" });
      await view.session.cookies.set({
        url: studio, name: "om_session", value: "test-" + account, httpOnly: true, secure: true, path: "/studio",
      });
      view.emit("will-redirect", { isMainFrame: true, url: studio });
      view.emit("did-navigate", {}, studio, 200);
    };
    return;
  }
  if (reauth) {
    // Translate only the fixture origin as in studio-expiry-smoke. Keep real Chromium navigations.
    const view = win.webContents;
    const load = view.loadURL.bind(view), currentURL = view.getURL.bind(view), on = view.on.bind(view);
    view.loadURL = url => load(url.replace(studio, fixture));
    view.getURL = () => currentURL().replace(fixture, studio);
    view.on = (name, handler) => name === "did-navigate"
      ? on(name, (event, url, ...args) => handler(event, url.replace(fixture, studio), ...args))
      : on(name, handler);
  }
  if (ownerQuit) {
    // The window is shown before recovery starts. Its initial frame can signal
    // readiness even with loadURL pending, including while quit drains.
    const emit = win.emit.bind(win);
    win.emit = (name, ...args) => name === "ready-to-show" ? false : emit(name, ...args);
    win.loadURL = async url => {
      assert.match(decodeURIComponent(url), /Sign-in incomplete/);
      readyPage.resolve(win);
      await once(win, "closed");
      throw Object.assign(Error("ERR_ABORTED"), { errno: -3 });
    };
    return;
  }
  if (cold) {
    const load = win.loadURL.bind(win);
    win.loadURL = async url => {
      if (url.startsWith(studio)) routed.push(url);
      else await load(url);
    };
  }
  win.webContents.on("did-finish-load", () => {
    const url = win.webContents.getURL();
    if (!url.startsWith("data:") || !decodeURIComponent(url).includes("<a href=")) return;
    pages.push(decodeURIComponent(url));
    readyPage.resolve(win);
  });
});
const committing = Promise.withResolvers(), release = Promise.withResolvers();
const launched = Promise.withResolvers();
const commits = [], notices = [], resumeSteps = [];
const rejectedSwitch = ["cancel", "decline-switch", "download"].includes(mode);
const completion = Promise.withResolvers();
let confirmations = 0;
let account = "A", prompts = 0, launches = 0, discard = false;
const cancelledLogin = Promise.withResolvers();
const documents = [];
let status = 200, held;
app.on("session-created", profile => {
  if (reauth && profile.storagePath) {
    profile.protocol.handle("od-fixture", async request => {
      const cookies = await profile.cookies.get({ url: studio, name: "om_session" });
      const identity = cookies[0]?.value ?? "guest";
      documents.push([request.url.replace(fixture, studio), identity]);
      held?.started.resolve();
      const response = held ? await held.promise : status;
      return new Response(response === 204 ? null : `<textarea></textarea>${identity}`, {
        status: response, headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
      });
    });
  }
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_, done) => done({ cancel: true }));
  const set = profile.cookies.set.bind(profile.cookies);
  if (profile.storagePath) {
    profile.cookies.set = async cookie => {
      commits.push(account);
      if (mode === "kill-before-commit") {
        writeFileSync(join(root, "before-commit"), "guest");
        process.kill(process.pid, "SIGKILL");
      }
      if (pending) { committing.resolve(); await release.promise; }
      await set(cookie);
      if (mode === "resume") resumeSteps.push("cookie committed");
    };
  }
  profile.fetch = async url => {
    if (mode === "failure" && launches === 1) return new Response(null, { status: 502 });
    if (url.endsWith("/exchange")) {
      await set({ url: studio, name: "om_session", value: "test-" + account, httpOnly: true, secure: true, path: "/studio" });
      return Response.json({ ok: true, user: { id: account }, workspaceId: "workspace" });
    }
    assert.equal(url, studio + "auth/me");
    return Response.json({ authenticated: true, user: { id: account }, activeWorkspaceId: "workspace" });
  };
});
function callback(url) {
  return new Promise((resolve, reject) => {
    get(url, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => {
        if (account === "B") completion.resolve(body);
        resolve(res.statusCode);
      });
    }).on("error", reject);
  });
}
shell.openExternal = async raw => {
  assert.ok(browser);
  launches++;
  const start = new URL(raw);
  assert.equal(start.searchParams.get("switch"), (mode === "switch" || rejectedSwitch) && account === "B" ? "1" : null);
  assert.equal(start.origin + start.pathname, studio + "auth/desktop/start");
  const target = new URL(start.searchParams.get("redirect_uri"));
  target.searchParams.set("code", "test");
  target.searchParams.set("state", start.searchParams.get("state"));
  launched.resolve(target);
  if (reauth && launches === 1) throw Error("Browser unavailable");
  if (mode === "callback" || (["blank", "timeout"].includes(mode) && launches === 1)) return;
  assert.equal(await callback(target), 200);
};
if (mode === "timeout") {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = ms => timeout(ms === 300000 ? 100 : ms);
}
dialog.showErrorBox = (_, message) => {
  notices.push(message);
};
dialog.showMessageBox = async (_, options) => {
  if (reauth) {
    assert.equal(options.buttons[options.cancelId], "Cancel");
    cancelledLogin.resolve();
    return { response: options.cancelId };
  }
  if (options.buttons?.[0] === "Switch Account") {
    confirmations++;
    assert.match(options.message, /sign out of Studio first.*Canceling later won’t sign you back in/);
    if (mode === "decline-switch") {
      decision.resolve();
      return { response: 1 };
    }
    return { response: 0 };
  }
  if (safe) {
    assert.equal(_, current());
    notices.push(options.message);
    return { response: 0 };
  }
  notices.push(options.message);
  assert.match(options.buttons.join(" "), /Retry|重试/);
  return { response: options.buttons.findIndex(label => /Retry|重试/.test(label)) };
};
dialog.showMessageBoxSync = (_, options) => {
  prompts++;
  if (mode === "resume") resumeSteps.push(options.buttons[0]);
  decision.resolve(options);
  return Number(discard);
};
const current = () => BrowserWindow.getAllWindows()[0];
function login(other = false) {
  readyPage = Promise.withResolvers();
  Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? []).find(item => item.label === (other ? "Switch Account…" : "Sign in")).click();
}
async function editor() {
  const win = current();
  await win.loadFile(fileURLToPath(new URL("./editor-fixture.html", import.meta.url)));
  await win.webContents.executeJavaScript("ready.then(() => true)");
  return win;
}
const read = win => win.webContents.executeJavaScript("[localStorage.draft, field.value]");
async function write(win, text) {
  await win.webContents.executeJavaScript(`ready.then(db => new Promise(resolve => {
    localStorage.draft = field.value = ${JSON.stringify(text)};
    const tx = db.transaction("drafts", "readwrite");
    tx.oncomplete = () => resolve(true);
    tx.objectStore("drafts").put(field.value, "current");
  }))`);
}
const initial = once(app, "browser-window-created");
await import("../dist/electron.js");
async function check() {
  const [, first] = await initial;
  if (ownerQuit) {
    assert.equal(await readyPage.promise, first);
    discard = true;
    app.once("quit", (_, code) => {
      const count = JSON.parse(readFileSync(join(data, "boot-sentinel.json"))).data.crashes;
      console.log("owner quit", code, "history", count);
      assert.equal(code, 0);
      assert.equal(count, 1);
      console.log("PASS owner recovery quit before paint");
    });
    app.quit();
    return;
  }
  if (reauth) {
    const view = first.webContents;
    const text = () => view.executeJavaScript("document.body.innerText.trim()");
    await once(view, "did-finish-load");
    assert.equal(await text(), "guest");
    login();
    await cancelledLogin.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(commits, []);
    assert.deepEqual(documents, [[studio, "guest"]]);
    const reload = once(view, "did-finish-load");
    login();
    await reload;
    assert.equal(await text(), "test-A");
    assert.deepEqual(documents, [[studio, "guest"], [studio, "test-A"]]);

    await view.executeJavaScript("document.querySelector('textarea').focus()");
    await view.insertText("draft");
    login();
    await decision.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(prompts, 1);
    assert.equal(documents.length, 2);
    assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "draft");

    const project = studio + "editor/p_1";
    const live = project + "?session=fixture#project/p_1";
    discard = true;
    await view.executeJavaScript("window.onbeforeunload = () => false; true", true);
    const discarded = once(view, "did-finish-load");
    login();
    await discarded;
    assert.equal(prompts, 2);
    assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "");
    await view.loadURL(live);
    const refreshed = once(view, "did-finish-load");
    login();
    await refreshed;
    assert.equal(view.getURL(), live);
    // Hold the response, not the login. A trusted edit after the request
    // started must cancel the reload without blocking input or losing focus.
    held = { ...Promise.withResolvers(), started: Promise.withResolvers() };
    await view.executeJavaScript("document.querySelector('textarea').focus()");
    login();
    await held.started.promise;
    assert.ok(first.isEnabled());
    const stopped = once(view, "did-stop-loading");
    view.sendInputEvent({ type: "char", keyCode: "x" });
    await delay(100);
    held.resolve(200);
    held = undefined;
    await stopped;
    assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "x");
    assert.equal(view.getURL(), live);
    await view.executeJavaScript("document.querySelector('textarea').value = ''");
    held = { ...Promise.withResolvers(), started: Promise.withResolvers() };
    login();
    await held.started.promise;
    const noCommit = once(view, "did-stop-loading");
    held.resolve(204);
    held = undefined;
    await noCommit;
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(first.isEnabled());
    assert.equal(view.getURL(), live);
    assert.equal(view.listenerCount("will-prevent-unload"), 0);
    const again = once(view, "did-finish-load");
    login();
    await again;
    assert.equal(view.getURL(), live);
    console.log("PASS trusted input cancelled slow reauthentication and the next login reloaded");
    async function fail(code) {
      status = code;
      const stopped = once(view, "did-stop-loading");
      void view.loadURL(project + "?private=fixture#project/p_1").catch(error => console.warn(error.code));
      await stopped;
      assert.match(view.getURL(), /^data:/);
      status = 200;
    }
    for (const code of [404, 401]) {
      await fail(code);
      const restored = once(view, "did-finish-load");
      login();
      await restored;
      assert.equal(view.getURL(), project);
    }
    // Capture the guest response before sign-in and release it only after the cookie flush.
    const cookies = view.session.cookies;
    const flush = cookies.flushStore.bind(cookies);
    async function signInDuringLoad() {
      const written = Promise.withResolvers();
      cookies.flushStore = async () => { await flush(); written.resolve(); };
      login();
      await Promise.race([written.promise, delay(5000).then(() => assert.fail("login still blocked"))]);
      cookies.flushStore = flush;
      await new Promise(resolve => setImmediate(resolve));
    }
    for (const code of [404, 401, 200]) {
      await cookies.remove(studio, "om_session");
      const start = documents.length;
      held = { ...Promise.withResolvers(), started: Promise.withResolvers() };
      const request = project + "?pending=" + code;
      void view.loadURL(request).catch(error => console.warn(error.code));
      await held.started.promise;
      await signInDuringLoad();
      assert.ok(view.isLoadingMainFrame());
      if (code === 200) {
        // Keep the request stalled past the five-second limit, then allow a new URL to commit.
        await delay(5300);
        const before = launches;
        await signInDuringLoad();
        assert.equal(launches, before + 1);
      }
      held.resolve(code);
      held = undefined;
      const signal = AbortSignal.timeout(5000);
      do {
        await once(view, "did-stop-loading", { signal });
      } while (view.getURL().startsWith("data:"));
      const expected = [[request, "guest"]];
      if (code !== 200) expected.push([project, "test-A"]);
      assert.deepEqual(documents.slice(start), expected, "late response " + code);
      assert.equal(view.getURL(), code === 200 ? request : project);
    }
    await fail(404);
    account = "B";
    const next = once(app, "browser-window-created");
    login();
    const [, second] = await next;
    await once(second.webContents, "did-finish-load");
    assert.equal(second.webContents.getURL(), studio);
    assert.deepEqual(documents.at(-1), [studio, "test-B"]);
    assert.ok(first.isDestroyed());
    console.log("PASS same-account guest reload, draft cancellation, late 404/401, stalled retry and account isolation");
    return exit(0);
  }
  assert.equal(await readyPage.promise, first);
  if (cold) {
    if (safe) assert.match(pages[0], /Safe mode/);
    if (mode === "cold-switch") {
      account = "B";
      login();
      assert.notEqual(await readyPage.promise, first);
      assert.deepEqual(commits, ["B"]);
      assert.ok(first.isDestroyed());
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(routed, []);
    console.log("PASS startup link", mode);
    return exit(0);
  }
  await editor();
  if (mode === "restart") {
    assert.deepEqual(await read(first), ["A only", "A only"]);
    console.log("PASS last account restored");
    return exit(0);
  }
  if (mode === "restart-guest") {
    assert.equal(JSON.parse(readFileSync(join(data, "studio-profiles.json"))).data.owner, null);
    assert.deepEqual(await read(first), ["guest", "guest"]);
    account = "B";
    login();
    await readyPage.promise;
    assert.deepEqual(await read(await editor()), ["guest", "guest"]);
    assert.deepEqual(commits, ["B"]);
    console.log("PASS B inherits guest draft after killed A commit");
    return exit(0);
  }
  if (mode === "unsent" || mode === "empty") {
    const dirty = mode === "unsent";
    let count = 0;
    for (const target of ["A", "A", "B"]) {
      account = target;
      const same = commits.at(-1) === target;
      const before = current();
      const view = before.webContents;
      await view.executeJavaScript("field.focus()");
      if (dirty && await view.executeJavaScript("!field.value")) await view.insertText("private-marker-724");
      const intact = () => view.executeJavaScript("field.value === 'private-marker-724'");
      assert.equal(await intact(), dirty);
      if (dirty && !same) {
        discard = false;
        const prior = [...commits];
        const asked = Promise.withResolvers();
        dialog.showMessageBoxSync = () => { prompts++; asked.resolve(); return Number(discard); };
        // Start a menu check on the local editor, then sign in before the
        // deferred check runs. Only the account switch may ask about the draft.
        const currentURL = view.getURL.bind(view);
        view.getURL = () => studio;
        Menu.getApplicationMenu().getMenuItemById("new").click();
        login();
        view.getURL = currentURL;
        await Promise.race([asked.promise, readyPage.promise]);
        await delay(50);
        assert.equal(prompts, ++count);
        assert.equal(current(), before);
        assert.ok(await intact());
        assert.deepEqual(commits, prior);
        const cookies = await view.session.cookies.get({ url: studio, name: "om_session" });
        assert.equal(cookies[0]?.value, prior.length ? "test-A" : undefined);
      }
      discard = true;
      if (same) {
        const refreshed = once(view.session.cookies, "changed");
        login();
        await refreshed;
        await view.session.cookies.flushStore();
        await delay(50);
        assert.equal(current(), before);
        assert.equal(await intact(), dirty);
      } else {
        login();
        await readyPage.promise;
        await editor();
        if (dirty) count++;
      }
      assert.equal(prompts, count);
    }
    assert.deepEqual(commits, ["A", "A", "B"]);
    console.log("PASS login, same account and switch", mode, prompts);
    return exit(0);
  }
  await write(first, "guest");
  if (mode === "kill-before-commit") first.webContents.session.flushStorageData();
  await first.webContents.executeJavaScript("sessionStorage.pendingIntent = \"guest draft\"");
  if (mode === "callback") await first.webContents.executeJavaScript("window.onbeforeunload = () => { const end = performance.now() + 600; while(performance.now() < end){}; return false; }; true", true);
  login();
  if (mode === "window-close") {
    await launched.promise;
    const [child] = first.getChildWindows();
    login();
    await delay(100);
    assert.equal(launches, 1);
    assert.deepEqual(first.getChildWindows(), [child]);
    assert.deepEqual(await read(first), ["guest", "guest"]);
    child.close();
    await delay(100);
    assert.ok(child.isDestroyed());
    assert.deepEqual(commits, []);
    assert.deepEqual(notices, []);
    assert.deepEqual(await read(first), ["guest", "guest"]);
    assert.equal(await first.webContents.executeJavaScript("sessionStorage.pendingIntent"), "guest draft");
    console.log("PASS single sign-in window and unchanged editor after close");
    return exit(0);
  }
  // Only the cookie hook may end this scenario. Never edit the guest page again.
  if (mode === "kill-before-commit") return;
  if (mode === "callback" || pending) {
    const target = await launched.promise;
    if (pending) await committing.promise;
    // Commit starts at did-navigate. Quitting while the interim document
    // is loading would cancel at the leave prompt, before the disk fault.
    if (mode === "resume" && first.webContents.isLoadingMainFrame()) await once(first.webContents, "did-stop-loading");
    const quit = Promise.withResolvers();
    app.exit = code => quit.resolve(code);
    app.on("quit", () => quit.resolve(0));
    const original = app.quit.bind(app);
    app.quit = () => quit.resolve(0);
    if (mode === "resume") {
      first.webContents.session.flushStorageData = () => { throw new Error("disk unavailable"); };
    }
    discard = mode !== "resume";
    const locked = Promise.withResolvers();
    if (pending) {
      const enable = first.setEnabled.bind(first);
      first.setEnabled = enabled => {
        enable(enabled);
        if (!enabled) locked.resolve();
      };
    }
    original();
    if (mode === "callback") await callback(target).catch(error => console.warn(error.code));
    if (pending) {
      await locked.promise;
      // Keep the write pending long enough to expose premature teardown or resume.
      await delay(250);
      assert.ok(!first.isDestroyed(), "quit must wait for the cookie write");
      assert.equal(first.isEnabled(), false, "prevent new edits during the final flush");
      release.resolve();
    }
    if (mode === "resume") {
      assert.equal(await readyPage.promise, first);
      assert.equal(prompts, 1);
      assert.equal(await first.webContents.executeJavaScript("document.querySelector('a')?.href"), studio,
        "keeping the editor after a failed quit should resume the committed sign-in");
      assert.deepEqual(resumeSteps, ["cookie committed", "Keep editing"]);
      assert.equal(JSON.parse(readFileSync(join(data, "studio-profiles.json"), "utf8")).data.active, "A");
      console.log("PASS committed login, cancelled failed quit and restored Studio recovery page");
    } else {
      assert.equal(await quit.promise, 0);
      if (mode === "callback") assert.deepEqual(commits, []);
    }
  } else if (["failure", "timeout", "blank"].includes(mode)) {
    assert.equal(await readyPage.promise, first);
    assert.equal(notices.length, 1);
    assert.match(notices[0], mode === "timeout" ? /timed out|超时/i : mode === "blank" ? /Waiting|等待/ : /502/);
    assert.equal(launches, 2);
    assert.deepEqual(commits, ["A"]);
  } else {
    assert.equal(await readyPage.promise, first);
    const a = await editor();
    assert.deepEqual(await read(a), ["guest", "guest"]);
    assert.equal(await a.webContents.executeJavaScript("sessionStorage.pendingIntent"), "guest draft");
    await write(a, "A only");
    const profile = a.webContents.session;
    const bounds = { x: 90, y: 80, width: 900, height: 640 };
    if (mode === "window-state") a.setBounds(bounds);
    account = "B";
    if (mode === "cancel") await a.webContents.executeJavaScript("window.onbeforeunload = () => false; true", true);
    if (mode === "download") {
      // Keep the actual transfer pending at its native destination chooser.
      dialog.showSaveDialog = () => release.promise;
      const original = a.webContents.getURL;
      a.webContents.getURL = () => studio;
      profile.emit("will-download", { preventDefault() {} }, {
        getURL: () => "https://assets.open-design.ai/fixture",
        getInitiatorOrigin: () => new URL(studio).origin,
        getFilename: () => "fixture",
      }, a.webContents);
      a.webContents.getURL = original;
    }
    login(mode === "switch" || rejectedSwitch);
    if (rejectedSwitch) {
      const prompt = await decision.promise;
      // A rejected switch must stay cancelled after the dialog returns.
      await delay(650);
      assert.deepEqual(commits, ["A"]);
      assert.equal(prompts, mode === "decline-switch" ? 0 : 1);
      assert.equal(confirmations, browser ? 1 : 0);
      if (mode === "download") {
        assert.equal(prompt.buttons[prompt.defaultId], "Wait for downloads");
        assert.equal(prompt.cancelId, prompt.defaultId);
        release.resolve({ canceled: true });
      }
      if (browser) {
        assert.equal(launches, mode === "decline-switch" ? 1 : 2);
        if (mode !== "decline-switch") {
          const page = await completion.promise;
          assert.match(page, /浏览器验证已完成，请回到 OpenDesign 继续。此页可以关闭。/);
          assert.match(page, /Browser verification is complete/);
          assert.doesNotMatch(page, /已登录|已换号|signed in|account switched/i);
        }
      }
      assert.equal(current(), a);
      assert.deepEqual(await read(a), ["A only", "A only"]);
      assert.equal((await profile.cookies.get({ url: studio, name: "om_session" }))[0].value, "test-A");
    } else {
      assert.notEqual(await readyPage.promise, a);
      if (mode === "switch") assert.equal(confirmations, browser ? 1 : 0);
      const b = await editor();
      assert.deepEqual(await read(b), [undefined, ""]);
      assert.notEqual(b.webContents.session, profile);
      if (mode === "window-state") assert.deepEqual(b.getBounds(), bounds);
      await write(b, "B only");
      if (safe) {
        const items = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? []);
        assert.ok(!items.some(item => item.label.startsWith("Check for updates")));
        assert.ok(!notices.some(message => /update/i.test(message)));
        assert.ok(items.some(item => item.label === "Export diagnostics"));
        assert.ok(items.some(item => item.label === "View or export legacy data"));
        assert.deepEqual(await read(b), ["B only", "B only"]);
      }
      account = "A";
      login();
      assert.notEqual(await readyPage.promise, b);
      const restored = await editor();
      assert.deepEqual(await read(restored), ["A only", "A only"]);
      assert.equal(restored.webContents.session, profile);
      if (mode === "window-state") assert.deepEqual(restored.getBounds(), bounds);
      assert.deepEqual(commits, ["A", "B", "A"]);
      profile.flushStorageData();
      if (safe) {
        assert.equal(app.isHardwareAccelerationEnabled(), false);
        assert.equal(pages.length, 4);
        for (const page of pages) assert.match(page, /Safe mode/);
      }
    }
  }
  console.log("PASS real Studio account menu", mode);
  exit(0);
}
void check().catch(error => { console.error(error); exit(1); });
