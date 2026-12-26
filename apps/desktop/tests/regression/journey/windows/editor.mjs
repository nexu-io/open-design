// Adapted from the Mac installed-module journey (1bd86861).
// Separate stock Electron host, only for the repository's internal test build.
// Use installed modules without changing the app bundle or its trust settings.
import { app, BrowserWindow, dialog, Menu, net, shell } from "electron";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const { OD_DIST, OD_SHOTS, OD_PHASE } = process.env;
assert.equal(process.versions.electron, "46.0.0-beta.7");
const scheme = "opendesign-next";
const activation = process.argv.includes(scheme + "://open");
if (!app.requestSingleInstanceLock({ activation })) app.exit(0);
assert(!activation);
let activations = 0;
app.on("second-instance", (_event, _argv, _dir, data) => { if (data.activation) activations++; });
const protocolArgs = [process.argv[1], "--user-data-dir=" + app.getPath("userData")];

const load = name => import(pathToFileURL(join(OD_DIST, name + ".js")));
const { bootstrapDesktopShell } = await load("main");
const { openAccountWindows } = await load("account-windows");
const { attachStudio, studio } = await load("studio");
const { attachContextMenu } = await load("context-menu");
const { projectsFor } = await load("project-windows");
const { attachRecentProject } = await load("recent-project");
const resume = OD_PHASE === "continue";
const text = "Unsent blue landscape";
const project = studio + "editor/one";
const asset = "https://open-design.ai/landscape.svg";
const art = '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="120"><rect width="260" height="120" fill="#cef"/><circle cx="185" cy="44" r="28" fill="orange"/><path d="M0 110L70 32L160 120H0" fill="#276"/></svg>';
let local, offline = false, expired = false, submissions = 0, exchanges = 0, callbacks = 0;
let stage = "bootstrap", timer, point = "start";
const journal = row => appendFileSync(OD_PHASE + ".jsonl", JSON.stringify(row) + "\n");
const wait = async test => {
  const deadline = Date.now() + (["login", "relogin"].includes(stage) ? 55000 : 18000);
  while (Date.now() < deadline) {
    if (await test()) return;
    await delay(60);
  }
  throw Error("timeout");
};
const run = (win, script) => win.webContents.executeJavaScript(script);
const imagePoint = js => js("(()=>{const r=document.querySelector('img').getBoundingClientRect();return {x:Math.round(r.x+25),y:Math.round(r.y+25)}})()");
const value = win => run(win, "document.querySelector('textarea').value");
const draft = win => run(win, "document.querySelector('textarea').focus()").then(() => win.webContents.insertText(text));
async function step(name, action) {
  stage = name;
  point = "action";
  const start = Date.now();
  timer = setTimeout(() => fail("deadline"), ["login", "relogin"].includes(name) ? 60000 : 35000);
  journal({ name, start });
  const result = await action();
  const win = result.win ?? result;
  // did-stop-loading can precede the first compositor frame on a hosted desktop.
  // Poll only for the image. Never replay the user action or its assertions.
  point = "capture";
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(250);
    assert(!win.isDestroyed() && !win.webContents.isCrashed());
    const image = await win.webContents.capturePage().catch(() => null);
    if (!image || image.isEmpty()) continue;
    const pixels = image.toBitmap();
    if (!pixels.some((v, i) => i % 4 === 0 && Math.abs(v - pixels[0]) > 32)) continue;
    writeFileSync(join(OD_SHOTS, name + ".png"), image.toPNG());
    break;
  }
  clearTimeout(timer);
  // A capture failure remains red, but it does not invalidate the editor state.
  const status = !result.reason && existsSync(join(OD_SHOTS, name + ".png")) ? "pass" : "fail";
  journal({ name, ms: Date.now() - start, status, reason: result.reason });
}
let restoredRequests = 0;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, local);
  res.setHeader("Cache-Control", "no-store");
  if (url.pathname === "/signin") {
    const callback = new URL(url.searchParams.get("redirect_uri"));
    if (callback.origin !== callbackOrigin || callback.pathname !== "/callback" || callback.hostname !== "127.0.0.1") {
      return res.writeHead(400).end();
    }
    callbacks++;
    // The product exchanges a code over loopback. Only the focus URI travels
    // through Windows ShellExecute. Never put browser parameters into the URI.
    point = "protocol";
    await external(scheme + "://open");
    await wait(() => activations === callbacks);
    point = "browser-return";
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", "fixture");
    return res.writeHead(302, { Location: callback.href }).end();
  }
  if (url.pathname === "/studio/editor/two" && !expired) restoredRequests++;
  if (url.pathname === "/landscape.svg" && submissions === 1) {
    return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(art);
  }
  if (url.pathname.endsWith("/generate")) {
    submissions++;
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => res.writeHead(body === text ? 200 : 400, { "Content-Type": "image/svg+xml" }).end(art));
    return;
  }
  if (expired) return res.writeHead(401).end("Expired");
  const name = url.pathname.endsWith("/one") ? "One" : url.pathname.endsWith("/two") ? "Two" : "Studio";
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
    <style>body{font:18px system-ui;margin:42px;color:#18413a}textarea,img,a{display:block;margin:20px 0}
    textarea{font:inherit;padding:14px;width:70%}button,a{font:inherit}footer{margin-top:3000px}</style>
    <b>Local Studio fixture</b><h1>${name}</h1><textarea></textarea><button>Generate</button>
    <img><a download="landscape.svg">Download</a>
    <footer class="om-capability-index" style="content-visibility:auto">More</footer>
    <script>
      document.querySelector("button").onclick = async () => {
        const response = await fetch("/generate",{method:"POST",body:document.querySelector("textarea").value});
        if (response.ok) {
          document.querySelector("a").href = URL.createObjectURL(await response.blob());
          document.querySelector("img").src = "${asset}";
        }
      };
    </script>`);
});
let callbackOrigin;
const external = shell.openExternal.bind(shell);
shell.openExternal = raw => {
  const start = new URL(raw);
  assert.equal(start.origin + start.pathname, studio + "auth/desktop/start");
  callbackOrigin = new URL(start.searchParams.get("redirect_uri")).origin;
  point = "browser-open";
  return external(new URL("/signin" + start.search, local).href);
};
dialog.showMessageBox = async (_, options) => {
  if (options.signal && options.message.includes("Waiting for browser")) {
    await once(options.signal, "abort");
  }
  return { response: options.cancelId ?? 0 };
};
dialog.showMessageBoxSync = (_, options) => options.cancelId ?? 0;
function fail(kind, error) {
  journal({ failed: stage, kind, point, line: Number(error?.stack?.match(/editor\.mjs:(\d+)/)?.[1]) || 0 });
  app.exit(1);
}
dialog.showErrorBox = () => fail("dialog");
process.on("uncaughtException", error => fail("exception", error));
process.on("unhandledRejection", error => fail("rejection", error));
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, ({ url }, done) =>
    done(url === asset ? { redirectURL: new URL("/landscape.svg", local).href }
      : { cancel: !local || new URL(url).origin !== new URL(local).origin }));
  profile.fetch = async url => {
    if (url === studio + "auth/desktop/exchange") {
      exchanges++;
      point = "exchange";
      expired = false;
      await profile.cookies.set({ url: studio, name: "om_session", value: "fixture", httpOnly: true, secure: true, path: "/studio" });
      return Response.json({ ok: true, user: { id: "fixture" }, workspaceId: "W" });
    }
    if (url === studio + "auth/me") return Response.json({ authenticated: true, user: { id: "fixture" }, activeWorkspaceId: "W" });
    if (url === studio + "api/projects") return Response.json({ projects: [{ id: "one" }] });
    throw Error("unexpected request");
  };
});

async function main() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  local = "http://127.0.0.1:" + server.address().port + "/studio/";
  await app.whenReady();
  if (!resume) {
    assert(app.setAsDefaultProtocolClient(scheme, process.execPath, protocolArgs));
    assert(app.isDefaultProtocolClient(scheme, process.execPath, protocolArgs));
    app.once("will-quit", () => app.removeAsDefaultProtocolClient(scheme, process.execPath, protocolArgs));
  }
  const runtime = bootstrapDesktopShell(app.getPath("userData"));
  const editors = [];
  const translate = url => url.replace(local, studio);
  net.isOnline = () => !offline;
  await openAccountWindows(app.getPath("userData"), runtime, (profile, login, ready) => {
    const win = new BrowserWindow({ width: 820, height: 670, webPreferences: { session: profile, sandbox: true } });
    const view = win.webContents;
    const original = view.getURL.bind(view);
    const navigate = view.loadURL.bind(view);
    view.getURL = () => translate(original());
    view.loadURL = url => navigate(url.replace(studio, local));
    const on = view.on.bind(view);
    view.on = (name, handler) => name === "did-fail-load"
      ? on(name, (event, code, description, url, ...rest) => handler(event, code, description, translate(url), ...rest))
      : name === "did-navigate"
      ? on(name, (event, url, ...args) => handler(event, translate(url), ...args)) : on(name, handler);
    const open = attachStudio(win, false, login);
    attachContextMenu(win, false, []);
    const recent = attachRecentProject(win, runtime, false, ready, ({ id }) => open(studio + "editor/" + id));
    editors.push({ win, login, recent, ready });
    return { win, open };
  });
  const { win, login, recent, ready } = editors[0];
  const view = win.webContents;
  const js = script => run(win, script);
  const loaded = url => !view.isLoading() && view.getURL() === url && ready();
  await wait(() => loaded(studio));
  if (resume) {
    await step("continue", async () => {
      assert.equal(runtime.getState().session.activeAccountId, "fixture");
      await recent();
      await wait(() => loaded(project));
      const saved = runtime.shellStore.getDraft("one");
      assert.equal(JSON.parse(saved.payloadJson), text);
      await js("document.querySelector('textarea').focus()");
      await view.insertText(JSON.parse(saved.payloadJson));
      assert.equal(await value(win), text);
      return win;
    });
  } else {
    await step("login", async () => {
      login();
      await wait(() => runtime.getState().session.activeAccountId === "fixture" && loaded(studio));
      assert.equal(callbacks, 1);
      assert.equal(exchanges, 1);
      return win;
    });
    await step("project", async () => {
      await view.loadURL(project);
      assert.equal(await js("document.querySelector('h1').innerText"), "One");
      return win;
    });
    await step("type", async () => {
      await draft(win);
      assert.equal(await value(win), text);
      runtime.shellStore.saveDraft({ draftId: "one", revision: 1, payloadJson: JSON.stringify(await value(win)), updatedAtMs: Date.now() });
      return win;
    });
    await step("generate", async () => {
      await js("document.querySelector('button').click()");
      await wait(() => js("document.querySelector('img').naturalWidth === 260"));
      assert.equal(submissions, 1);
      return win;
    });
    for (const name of ["download", "save"]) await step(name, async () => {
      const target = join(process.cwd(), name === "save" ? "另存 图片.svg" : "download.svg");
      const done = Promise.withResolvers();
      // Translate the loopback blob metadata only for the internal fixture.
      view.session.prependOnceListener("will-download", (_, item) => {
        const url = item.getURL();
        assert.equal(item.getInitiatorOrigin(), new URL(local).origin);
        if (name === "save") assert.equal(url, new URL("/landscape.svg", local).href);
        else assert(url.startsWith("blob:" + new URL(local).origin));
        item.getURL = () => url.replace(new URL(local).origin, new URL(studio).origin);
        item.getInitiatorOrigin = () => new URL(studio).origin;
        item.setSaveDialogOptions = options => {
          assert(options.defaultPath.endsWith(".svg"));
          item.setSavePath(target);
        };
        item.once("done", (_, state) => done.resolve(state));
      });
      if (name === "download") await js("document.querySelector('a').click()");
      else {
        const popup = Menu.prototype.popup;
        const shown = Promise.withResolvers();
        Menu.prototype.popup = function() { shown.resolve(this); };
        try {
          const { x, y } = await imagePoint(js);
          for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, button: "right", x, y, clickCount: 1 });
          const save = (await shown.promise).items.find(item => item.label === "Save Image As…");
          assert(save?.enabled);
          save.click();
        } finally { Menu.prototype.popup = popup; }
      }
      assert.equal(await done.promise, "completed");
      assert.equal(readFileSync(target, "utf8"), art);
      assert.equal(readFileSync("download.svg", "utf8"), art);
      await js("document.querySelector('a').textContent = '" + name + ".svg saved'");
      return win;
    });
    await step("windows", async () => {
      projectsFor(win).open(studio + "editor/two");
      const other = editors[1].win;
      await wait(() => !other.webContents.isLoading() && other.webContents.getURL() === studio + "editor/two");
      const { projectId } = await load("project-route");
      assert.equal(projectId(view.getURL()), "one");
      assert.equal(projectId(other.webContents.getURL()), "two");
      assert.equal(other.webContents.session, view.session);
      assert.equal(await value(other), "");
      await run(other, "document.querySelector('textarea').focus()");
      await other.webContents.insertText("Second project");
      assert.equal(await value(other), "Second project");
      assert.equal(await value(win), text);
      projectsFor(win).open(studio + "editor/two");
      assert.equal(editors.length, 2);
      return other;
    });
    const other = editors[1].win;
    await step("online", async () => {
      const second = other.webContents;
      const url = studio + "editor/two";
      const port = server.address().port;
      // Suppress the independent three-second auto retry so only the user
      // click can restore the page. Chromium must see a real TCP refusal.
      offline = true;
      point = "disconnect";
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
      const refused = once(second, "did-fail-load");
      await second.loadURL(url).catch(() => {});
      assert.equal((await refused)[1], -102);
      await wait(() => second.getURL().startsWith("data:") && !second.isLoading());
      assert.match(await run(other, "document.body.innerText"), /Studio is unavailable/);
      const before = restoredRequests;
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      point = "click-retry";
      other.show();
      other.focus();
      const {x, y} = await run(other, `(() => {
        const a = document.querySelector('a');
        if (a.innerText !== 'Try again') throw Error('missing retry');
        const r = a.getBoundingClientRect();
        return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2)};
      })()`);
      const click = once(second, "will-navigate");
      for (const type of ["mouseDown", "mouseUp"])
        second.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
      assert.equal((await click)[0].url, studio);
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline && (second.getURL() !== url || second.isLoading())) await delay(50);
      assert.equal(await value(win), text);
      assert.equal(submissions, 1);
      if (second.getURL() !== url || restoredRequests !== before + 1)
        return { win: other, reason: "ERR_CONNECTION_REFUSED then Retry did not restore project Two exactly once" };
      assert.equal(await run(other, "document.querySelector('h1').innerText"), "Two");
      return other;
    });
    offline = false;
    await step("expired", async () => {
      expired = true;
      await other.webContents.loadURL(studio + "editor/two").catch(() => {});
      await wait(() => !other.webContents.isLoading() && other.webContents.getURL().startsWith("data:"));
      assert.match(await run(other, "document.body.innerText"), /session has expired/);
      return other;
    });
    await step("relogin", async () => {
      await run(other, "document.querySelector('a').click()");
      await wait(() => ready() && exchanges === 2 && !other.webContents.isLoading() && other.webContents.getURL() === studio + "editor/two");
      assert.equal(callbacks, 2);
      assert.equal(runtime.getState().session.activeAccountId, "fixture");
      assert.equal(await value(win), text);
      return other;
    });
    win.show();
    win.focus();
    await delay(500);
    assert.equal(submissions, 1);
    assert.equal(activations, 2);
    assert(app.removeAsDefaultProtocolClient(scheme, process.execPath, protocolArgs));
    await view.session.cookies.flushStore();
  }
  view.session.flushStorageData();
  assert.equal(runtime.shutdown(), "complete");
  app.exit(0);
}
main().catch(error => fail("check", error));
