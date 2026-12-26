import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { chmodSync, realpathSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, WebContentsView, dialog, Menu, nativeTheme, powerMonitor, shell } from "electron";
import { desktopOptions } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { configureDesktopPaths, armStartup } from "../../../dist/startup.js";
import { requestLogin } from "../../../dist/login-action.js";
import { attachStudio, studio } from "../../../dist/studio.js";
import { attachRecentProject } from "../../../dist/recent-project.js";
import { attachLinks } from "../../../dist/deep-links.js";
import { attachContextMenu, configureSpelling } from "../../../dist/context-menu.js";
import { preferencesMenu, downloadNotificationsEnabled } from "../../../dist/preferences.js";
import { attachDownloads } from "../../../dist/downloads.js";
import { probeFolder } from "../../../dist/download-folder.js";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { checkDestination } from "../../../dist/storage-check.js";
import { checkForUpdate } from "../../../dist/updater.js";
import { loopback } from "../../update-source.mjs";
import { audit, localized } from "./audit.mjs";

const { root, id, axes, phase, dir } = JSON.parse(process.env.OD_PAIR);
// Compare canonical paths on macOS where /var aliases /private/var.
assert.equal(realpathSync(app.getPath("userData")), realpathSync(root));
const data = configureDesktopPaths(app);
const zh = axes.language === "zh";
const draft = zh ? "未发送的草稿" : "Unsent draft";
const file = join(root, "steps.json");
const steps = phase === "restart" ? JSON.parse(readFileSync(file)) : {};
const project = studio + "editor/one";
const version = "1.0.0-beta.4";
const startup = armStartup(data, version);
const activate = attachLinks(axes.entry==="link", "opendesign-next");
const notices = [];
dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response:1 }; };
dialog.showErrorBox = () => { throw Error("unexpected dialog"); };
app.getLoginItemSettings = () => ({ status:"not-registered" });
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
configureSpelling();
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest({ urls:["http://*/*","https://*/*"] }, ({url}, done) =>
    done({ cancel:!url.startsWith("http://127.0.0.1:") }));
  profile.fetch = async url => {
    if (url.endsWith("/exchange")) {
      await profile.cookies.set({ url:studio, name:"om_session", value:"fixture", httpOnly:true, secure:true, path:"/studio" });
      return Response.json({ ok:true, user:{id:"fixture"}, workspaceId:"W" });
    }
    if (url.endsWith("/api/projects")) return Response.json({ projects:[{id:"one"}] });
    assert.ok(url.endsWith("/auth/me"));
    return Response.json({ authenticated:true, user:{id:"fixture"}, activeWorkspaceId:"W" });
  };
});
shell.openExternal = async raw => {
  const request = new URL(raw);
  const callback = new URL(request.searchParams.get("redirect_uri"));
  assert.equal(callback.hostname,"127.0.0.1");
  callback.searchParams.set("code","fixture");
  callback.searchParams.set("state",request.searchParams.get("state"));
  const tab = new WebContentsView({ webPreferences:{partition:"browser"} });
  try { await tab.webContents.loadURL(callback.href); }
  finally { tab.webContents.close(); }
};
async function until(test) {
  for (let i=0; i<100; i++) { if (await test()) return; await delay(30); }
  throw Error("condition timed out");
}
let submitted = 0;
const server = createServer((req,res) => {
  res.setHeader("Cache-Control","no-store");
  if (req.method === "POST" && req.url === "/generate") {
    submitted++;
    return res.end(zh ? "生成完成" : "Generated");
  }
  res.setHeader("Content-Type","text/html; charset=utf-8");
  res.end(`<!doctype html><style>
  body{background:white;color:#202020;font:20px sans-serif;margin:36px}
  textarea,button,output{display:block;background:inherit;color:inherit;font:inherit;margin:16px 0;padding:8px}
  @media(prefers-color-scheme:dark){body{background:#171717;color:white}}
  </style><h1>${zh?"项目":"Project"}</h1><textarea></textarea>
  <button onclick="fetch('/generate',{method:'POST'}).then(r=>r.text()).then(t=>document.querySelector('output').textContent=t)">${zh?"生成":"Generate"}</button>
  <output>${zh?"就绪":"Ready"}</output>`);
});

async function main() {
  if (process.platform === "darwin") app.focus({ steal:true });
  const runtime = bootstrapDesktopShell(data, undefined, { startup });
  desktopOptions(data).save({ language:axes.language });
  nativeTheme.themeSource = axes.theme;
  app.setAccessibilitySupportEnabled(axes.accessibility === "on");
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  const win = new BrowserWindow({show:phase==="restart" || axes.entry!=="link",width:860,height:620, autoHideMenuBar:true, webPreferences:{partition:"pair"}});
  const view = win.webContents;
  const js = code => view.executeJavaScript(code,true);
  const load = view.loadURL.bind(view), current = view.getURL.bind(view);
  view.loadURL = url => load(url.replace(studio,local));
  view.getURL = () => current().replace(local,studio);
  const listen = view.on.bind(view);
  view.on = (name,handler) => name === "did-fail-load" ? listen(name,(e,code,detail,url,...args)=>
    handler(e,code,detail,url.replace(local,studio),...args)) : listen(name,handler);
  const open = attachStudio(win,zh,assert.fail,runtime.getState().boot.safeModeActive);
  view.on = listen;
  // Native menus/dialogs are outside capturePage. Mirror only the labels actually received.
  async function labels(items) {
    await js(`(()=>{
      const box = document.createElement("aside");
      box.style.cssText="position:fixed;right:24px;top:24px;padding:24px;background:inherit;color:inherit;border:1px solid;white-space:pre-wrap;line-height:1.6";
      box.textContent=${JSON.stringify(items.join("\n"))};
      document.body.append(box);
    })()`);
  }
  async function shot(name) {
    // First capture on Intel Mac can precede a composited frame.
    if (process.platform === "darwin" && ["safe", "login"].includes(name)) {
      await Promise.race([
        js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))"),
        delay(3000).then(() => { throw Error("paint timed out"); }),
      ]);
    }
    await delay(65);
    const image = await Promise.race([view.capturePage(undefined,{stayHidden:true,stayAwake:true})
      .catch(() => { throw Error("capture failed"); }),
      delay(2000).then(()=>{ throw Error("capture timed out"); })]);
    assert.ok(!image.isEmpty());
    const path = id + "-" + name + ".png";
    writeFileSync(join(dir,path),image.toPNG());
    return path;
  }
  async function step(name, run) {
    const start = Date.now();
    const result = steps[name] = {status:"fail",shot:null};
    try {
      await run();
      result.shot = await shot(name);
      result.status = "pass";
    } catch (err) {
      const line = err.stack?.match(/(?:scenario|audit)\.mjs:\d+:\d+/)?.[0];
      result.reason = name + " " + (err.code ?? err.name) + " " + (line ?? "native");
      try { result.shot = await shot(name); } catch { /* renderer unavailable */ }
    }
    if (["settings","menu","update","download"].includes(name)) await js("document.querySelector('aside')?.remove()");
    result.ms = Date.now()-start;
    writeFileSync(file,JSON.stringify(steps));
    return result.status === "pass";
  }
  const loaded = () => once(view,"did-finish-load",{signal:AbortSignal.timeout(5000)});
  const text = () => js("document.querySelector('textarea').value");
  if (phase === "restart") {
    await step("restart", async () => {
      assert.equal(runtime.getState().boot.safeModeActive,true);
      const ready = loaded();
      open();
      await ready;
      await audit(view,zh);
      assert.equal(await js("document.querySelector('h1').innerText"),zh?"安全模式":"Safe mode");
      await shot("safe");
      // Allow only the local equivalent of the product-approved safe-mode link.
      view.once("will-navigate", event => {
        if (event.url !== studio || event.defaultPrevented) return;
        event.preventDefault();
        setImmediate(() => view.loadURL(studio));
      });
      const back = loaded();
      js("document.querySelector('a').click()").catch(()=>{});
      await back;
      assert.equal(view.getURL(),studio);
      assert.equal(JSON.parse(runtime.shellStore.getDraft("editor").payloadJson),draft);
      assert.equal(downloadNotificationsEnabled(),false);
      await js("document.querySelector('textarea').value=" + JSON.stringify(JSON.parse(runtime.shellStore.getDraft("editor").payloadJson)));
      assert.equal(await text(),draft);
    });
    return;
  }
  const edit = () => js("document.querySelector('textarea').value="+JSON.stringify(draft));
  const session = { activeAccountId:"fixture", hydrationId:1, phase:"Active" };
  const active = { dataRootDir:data, getState:()=>({...runtime.getState(),session}) };
  activate(active, win, () => true);
  await view.loadURL(studio);
  await edit();
  await until(()=>win.isVisible());
  let sibling;
  if (axes.windows === "2") {
    sibling = new BrowserWindow({width:600,height:440,webPreferences:{session:view.session}});
    await sibling.loadURL(local + "editor/two");
    await sibling.webContents.executeJavaScript("document.querySelector('textarea').value='second'");
  }
  win.focus();
  if (axes.window === "minimized") win.minimize();
  if (axes.window === "maximized") win.maximize();
  if (axes.window === "fullscreen") win.setFullScreen(true);
  await step("login",async () => {
    await until(() => ({minimized:win.isMinimized(),maximized:win.isMaximized(),fullscreen:win.isFullScreen(),
      normal:!win.isMinimized() && !win.isMaximized() && !win.isFullScreen()})[axes.window]);
    assert.equal(app.isAccessibilitySupportEnabled(),axes.accessibility === "on");
    assert.equal(BrowserWindow.getAllWindows().length,Number(axes.windows));
    const login = await requestLogin(win,zh,new AbortController().signal);
    assert.equal(login?.accountId,"fixture");
    await login.commit(view.session);
    await until(() => !win.isMinimized());
    assert.equal(await text(),draft);
    assert.equal(await js("matchMedia('(prefers-color-scheme:dark)').matches"),axes.theme==="dark");
    await audit(view,zh);
  });
  await step("link",async () => {
    if (axes.entry === "link") {
      view.sendInputEvent({ type:"keyDown", keyCode:"Shift" });
      view.sendInputEvent({ type:"keyUp", keyCode:"Shift" });
      await delay(1050);
    }
    if (win.isFullScreen()) win.hide(); else win.minimize();
    await until(() => !win.isVisible() || win.isMinimized());
    app.emit("open-url",{preventDefault(){}}, "opendesign-next://open");
    await until(() => win.isVisible() && !win.isMinimized());
    assert.equal(await text(),draft);
  });
  await step("project",async () => {
    const resume = attachRecentProject(win,active,zh,()=>true,p=>open(studio+"editor/"+p.id));
    await view.loadURL(project);
    if (axes.entry === "resume") {
      await view.loadURL(studio);
      session.activeAccountId = "other";
      await resume();
      assert.equal(view.getURL(),studio);
      session.activeAccountId = "fixture";
      const ready = loaded();
      await resume();
      await ready;
    }
    assert.equal(view.getURL(),project);
    await edit();
    assert.equal(await text(),draft);
  });
  await step("generate",async () => {
    await js("document.querySelector('button').click()");
    await until(async () => await js("document.querySelector('output').innerText") === (zh?"生成完成":"Generated"));
    assert.equal(submitted,1);
    await audit(view,zh);
  });
  await step("menu",async () => {
    attachContextMenu(win,zh,[]);
    let menu;
    Menu.prototype.popup = function() { menu = this.items.filter(i => i.type!=="separator"); };
    const point = await js("(()=>{const t=document.querySelector('textarea'); t.focus(); const r=t.getBoundingClientRect();return {x:Math.round(r.x+10),y:Math.round(r.y+10)}})()");
    for (const type of ["mouseDown","mouseUp"]) view.sendInputEvent({type,...point,button:"right",clickCount:1});
    await until(()=>menu);
    await labels(menu.map(i=>i.label));
    assert.deepEqual(menu.map(i=>i.label),zh?["撤销","重做","剪切","复制","粘贴","粘贴为纯文本","全选"]:
      ["Undo","Redo","Cut","Copy","Paste","Paste as Plain Text","Select All"]);
    menu.at(-1).click();
    await until(async()=>await js("window.getSelection().toString()")===draft);
  });
  await step("settings",async () => {
    const prefs = preferencesMenu(win,zh,false);
    assert.equal(prefs.label,zh?"桌面选项":"Desktop Options");
    Menu.setApplicationMenu(Menu.buildFromTemplate([prefs]));
    for (const item of prefs.submenu.items) if (item.type!=="separator") localized(item.label,zh);
    await labels([prefs.label,...prefs.submenu.items.map(i=>i.label)]);
    const notify = prefs.submenu.items[2];
    assert.equal(notify.checked,true);
    notify.click();
    assert.equal(downloadNotificationsEnabled(),false);
    assert.equal(await text(),draft);
  });
  await step("download",async () => {
    const folder = join(root,"download");
    mkdirSync(folder);
    const { directory } = axes;
    app.setPath("downloads",root);
    desktopOptions(data).save({directory:folder});
    const wait = Promise.withResolvers();
    const original = fs.lstat;
    const access = fs.access;
    // Windows chmod does not change a directory ACL. Simulate access denial only
    // for the selected fixture folder, keeping fallback and file writes real.
    if (directory==="readonly" && process.platform==="win32") {
      fs.access = async (path,...args) => {
        if (path===folder) throw Object.assign(Error("Read-only folder"), { code:"EACCES" });
        return access(path,...args);
      };
      syncBuiltinESMExports();
    } else if (directory==="readonly") chmodSync(folder,0o500);
    if (directory==="stalled") {
      // Only the test directory stalls. Chromium and the alternate path stay live.
      fs.lstat = async (path,...args) => {
        if (path===folder) await wait.promise;
        return original(path,...args);
      };
      syncBuiltinESMExports();
    }
    try {
      const probe = probeFolder(folder);
      assert.equal(await text(),draft);
      assert.equal(await probe, directory==="stalled"?"unchecked":directory==="readonly"?"unavailable":"verified");
      assert.equal(await checkDestination(folder,directory==="full"?Number.MAX_SAFE_INTEGER:10),
        directory==="full"?"full":directory==="readonly"?"denied":undefined);
      const fallback = directory==="readonly" || directory==="stalled";
      let suggested;
      const path = join(root,"saved.txt");
      view.session.once("will-download",(_,item)=>{
        const url = item.getURL().replace(new URL(local).origin,new URL(studio).origin);
        item.getURL = ()=>url;
        item.getInitiatorOrigin = ()=>new URL(studio).origin;
        const set = item.setSaveDialogOptions.bind(item);
        item.setSaveDialogOptions = options => { suggested = options.defaultPath; set(options); };
      });
      const downloads = attachDownloads(win,[],runtime);
      const saved = Promise.withResolvers();
      view.session.once("will-download",(event,item)=>{
        if (event.defaultPrevented || downloads.directCount!==1) return saved.resolve("blocked");
        item.setSavePath(path);
        item.once("done",(_,state)=>saved.resolve(state));
      });
      await js(`(()=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([document.querySelector("textarea").value]));a.download="export.txt";a.click()})()`);
      assert.equal(await saved.promise,"completed");
      assert.equal(downloads.directCount,0);
      assert.equal(readFileSync(path,"utf8"),draft);
      assert.equal(suggested,join(fallback?root:folder,"export.txt"));
      if (fallback) {
        const message = notices.pop();
        localized(message,zh);
        await labels([message]);
      }
    } finally {
      wait.resolve();
      fs.lstat = original;
      fs.access = access;
      syncBuiltinESMExports();
      if (directory==="readonly" && process.platform!=="win32") chmodSync(folder,0o700);
    }
  });
  await step("update",async () => {
    const feed = await loopback(Buffer.from(version),version);
    try {
      await checkForUpdate(win,runtime,assert.fail,feed.source,{platform:"darwin",arch:process.arch,version},assert.fail,true);
      assert.equal(feed.requests(),1);
      await labels([notices.at(-1)]);
      assert.equal(notices.pop(),zh?"暂无可用更新。":"No updates available.");
    } finally { feed.close(); }
  });
  await step("network",async () => {
    if (axes.network==="offline" || axes.network==="reconnect") {
      const previousPort = server.address().port;
      await new Promise(resolve => server.close(resolve));
      try {
        assert.equal(await js("fetch('/probe').then(()=>false,()=>true)"),true);
        assert.equal(await text(),draft);
        await shot("disconnected");
      } finally {
        server.listen(previousPort,"127.0.0.1");
        await once(server,"listening");
      }
      assert.equal(await js("fetch('/probe').then(r=>r.ok)"),true);
      assert.equal(await text(),draft);
    }
    const code = {offline:-106,reconnect:-102,proxy:-130,"wrong-date":-201}[axes.network];
    if (code) {
      const ready = loaded();
      if (axes.network === "reconnect") {
        const port = server.address().port;
        await new Promise(resolve => server.close(resolve));
        await assert.rejects(view.loadURL(project), error => ["ERR_CONNECTION_REFUSED","ERR_ABORTED"].includes(error.code));
        server.listen(port,"127.0.0.1");
        await once(server,"listening");
      } else view.emit("did-fail-load",{},code,"",project,true);
      await ready;
      await audit(view,zh);
      const hint = await js("document.querySelector('p').innerText");
      assert.match(hint,code===-201?/系统日期|system date/:code===-130?/代理|proxy/:/网络连接|connection/);
      await shot("offline");
      const { retryTarget } = await import("../../../dist/studio-recovery.js");
      assert.equal(retryTarget(view),project);
      let navigating = "no event";
      view.once("will-navigate", e => {
        navigating = [e.url === studio, e.defaultPrevented, view.isLoadingMainFrame()].join("-");
      });
      const back = once(view,"did-finish-load",{signal:AbortSignal.timeout(1600)});
      if (axes.network==="reconnect") powerMonitor.emit("resume");
      else js("document.querySelector('a').click()").catch(()=>{});
      try { await back; } catch {
        const error = Error();
        error.name = "No navigation after Retry (Studio target, prevented, loading) " + navigating;
        throw error;
      }
    }
    assert.equal(view.getURL(),project);
    assert.equal(submitted,1);
    if (sibling) assert.equal(await sibling.webContents.executeJavaScript("document.querySelector('textarea').value"),"second");
  });
  if (view.getURL() !== project) await view.loadURL(project);
  await edit();
  await step("crash",async () => {
    runtime.shellStore.saveDraft({draftId:"editor",revision:1,payloadJson:JSON.stringify(await text()),updatedAtMs:1234});
    const recovery = loaded();
    view.forcefullyCrashRenderer();
    await recovery;
    await audit(view,zh);
    assert.equal(await js("document.querySelector('a').innerText"),zh?"重试":"Try again");
  });
  // Simulate two further incomplete starts. The next process reads the real sentinel and WAL.
  armStartup(data,version);
  armStartup(data,version);
}
function failed(error) {
  const line = error?.stack?.match(/scenario\.mjs:(\d+)/)?.[1] ?? "unknown";
  writeFileSync(join(root, "failure.txt"), phase + " stopped at scenario.mjs:" + line);
  app.exit(1);
}
app.whenReady().then(main).then(()=>{
  writeFileSync(join(root, phase + ".done"), "PASS " + phase, {flag:"wx"});
  app.exit(0);
},failed);
