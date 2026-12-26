import { checkProjects } from "./checks.mjs";
// Separate stock Electron host, only for the repository's internal test build.
// Use installed modules without changing the app bundle or its trust settings.
import { app, BrowserWindow, dialog, Menu, shell } from "electron";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const { OD_DIST, OD_SHOTS, OD_PHASE } = process.env;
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
let local, projectRequests = 0, expired = false, submissions = 0, exchanges = 0, callbacks = 0;
let retryFailure;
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
  const win = await action();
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
  const reason = !existsSync(join(OD_SHOTS, name + ".png")) ? "Renderer screenshot unavailable" :
    name === "retry" ? retryFailure : undefined;
  journal({ name, ms: Date.now() - start, status: reason ? "fail" : "pass", reason });
}
const server = createServer((req, res) => {
  const url = new URL(req.url, local);
  res.setHeader("Cache-Control", "no-store");
  if (url.pathname === "/signin") {
    const callback = new URL(url.searchParams.get("redirect_uri"));
    if (callback.origin !== callbackOrigin || callback.pathname !== "/callback" || callback.hostname !== "127.0.0.1") {
      return res.writeHead(400).end();
    }
    callbacks++;
    point = "browser-return";
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", "fixture");
    return res.writeHead(302, { Location: callback.href }).end();
  }
  if (url.pathname === "/studio/editor/retry") projectRequests++;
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
  app.setAccessibilitySupportEnabled(true);
  const runtime = bootstrapDesktopShell(app.getPath("userData"));
  const editors = [];
  const translate = url => url.replace(local, studio);

  await openAccountWindows(app.getPath("userData"), runtime, (profile, login, ready) => {
    const win = new BrowserWindow({ width: 820, height: 670, webPreferences: { session: profile, sandbox: true } });
    const view = win.webContents;
    const original = view.getURL.bind(view);
    const navigate = view.loadURL.bind(view);
    view.getURL = () => translate(original());
    view.loadURL = url => navigate(url.replace(studio, local));
    const on = view.on.bind(view);
    view.on = (name, handler) => name === "did-fail-load"
      ? on(name, (event, code, description, url, ...args) => handler(event, code, description, translate(url), ...args))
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
      const target = join(process.cwd(), name + ".svg");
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
      await js("document.querySelector('a').textContent = '" + name + ".svg saved'");
      return win;
    });
    await step("windows", async () => {
      projectsFor(win).open(studio + "editor/two");
      const other = editors[1].win;
      await wait(() => !other.webContents.isLoading() && other.webContents.getURL() === studio + "editor/two");
      const { projectId } = await load("project-route");
      checkProjects(projectId, view.getURL(), other.webContents.getURL());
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
    const retryUrl = studio + "editor/retry";
    const port = server.address().port;
    let probe, refused = 0;
    await step("offline", async () => {
      point = "stop-server";
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
      assert.equal(await js("fetch('/ping').then(()=>false,()=>true)"), true);
      projectsFor(win).open(retryUrl);
      probe = editors[2].win;
      const target = probe.webContents;
      target.on("did-fail-load", (_, code, description, url, main) => {
        if (main && code === -102 && url === retryUrl) refused++;
      });
      point = "connection-refused";
      await wait(() => refused && !target.isLoading() && target.getURL().startsWith("data:"));
      assert.equal(await run(probe, "document.querySelector('a').innerText"), "Try again");
      assert.equal(await value(win), text);
      assert.equal(await value(other), "Second project");
      return probe;
    });
    await step("online", async () => {
      // Exhaust all three automatic retries with the service still stopped.
      // Only the user's click may trigger the next project request.
      point = "automatic-retries";
      await wait(() => refused === 4 && !probe.webContents.isLoading() && probe.webContents.getURL().startsWith("data:"));
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      assert.equal(await js("fetch('/ping').then(r=>r.status)"), 200);
      assert.equal(await value(win), text);
      assert.equal(await value(other), "Second project");
      return win;
    });
    await step("retry", async () => {
      probe.show();
      probe.focus();
      const target = probe.webContents;
      assert.equal(projectRequests, 0);
      let clicks = 0, loading = false;
      target.on("will-navigate", e => {
        if (e.url === studio) { clicks++; loading = target.isLoadingMainFrame(); }
      });
      const { x, y } = await run(probe, "(()=>{const r=document.querySelector('a').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
      for (const type of ["mouseDown", "mouseUp"]) target.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
      await wait(() => clicks > 0);
      const until = Date.now() + 5000;
      while (Date.now() < until && (target.isLoading() || target.getURL() !== retryUrl)) await delay(60);
      if (clicks !== 1 || projectRequests !== 1 || target.isLoading() || target.getURL() !== retryUrl ||
          !await run(probe, "!!document.querySelector('textarea')")) {
        retryFailure = "Try again did not restore project after 4 refused connections. clicks=" + clicks +
          " loadingAtClick=" + loading + " projectRequests=" + projectRequests;
      }
      assert.equal(await value(win), text);
      assert.equal(await value(other), "Second project");
      return probe;
    });
    probe.destroy();
    other.show();
    other.focus();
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
    await step("image", async () => {
      assert(app.isAccessibilitySupportEnabled());
      assert.equal(await js("getComputedStyle(document.querySelector('footer')).contentVisibility"), "visible");
      const { x, y } = await imagePoint(js);
      const popup = Menu.prototype.popup;
      let menus = 0;
      Menu.prototype.popup = function(options) {
        assert(this.items.some(item => item.label === "Copy Image"));
        menus++;
        setTimeout(() => this.closePopup(win), 100);
        return popup.call(this, options);
      };
      for (let i = 0; i < 12; i++) {
        const event = once(view, "context-menu");
        for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, x, y, button: "right", clickCount: 1 });
        assert.equal((await event)[1].mediaType, "image");
        await delay(250);
        assert.equal(menus, i + 1);
        assert.equal(await value(win), text);
      }
      assert.equal(submissions, 1);
      return win;
    });
  }
  view.session.flushStorageData();
  assert.equal(runtime.shutdown(), "complete");
  app.exit(0);
}
main().catch(error => fail("check", error));
