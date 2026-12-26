import { observeDialogs } from "./quit-dialog.mjs";
import { app, BrowserWindow } from "electron";
import { once } from "node:events";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { attachStudio } from "../dist/studio.js";
const stage = process.argv.at(-1);
const root = process.env.OD_SMOKE_ROOT;
app.commandLine.appendSwitch("lang","en-US");
app.setPath("userData", root);
const deadline = setTimeout(() => { console.error("timeout", stage); app.exit(2); }, 14000);
app.whenReady().then(async () => {
const runtime = bootstrapDesktopShell(root);
const a = new BrowserWindow({ show: true }), b = new BrowserWindow({ show: true });
const view = a.webContents, sibling = b.webContents, profile = view.session;
const editors = new Map(), group = {editors, switching:false, closingOne:false};
const downloads = { directCount:0, saveCount:0, admissions:0, children:new Set(), closing:false, disposeFeedback() {} };
let commits = 0, flushes = 0, issue = 0;
const record = event => console.log(event, runtime.getState().quit.phase, JSON.stringify({commits,flushes,issue}));
const pending = Promise.withResolvers(), release = Promise.withResolvers(), committed = Promise.withResolvers();
profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_, done) => {
  pending.resolve();
  void release.promise.then(() => done({cancel: true}));
});
const open = attachStudio(a, false, assert.fail);
for(const win of [a,b]) { editors.set(win, downloads); attachQuit(win,runtime,downloads,undefined,group); }
const { prompts, notices } = observeDialogs();
view.on("did-fail-load", (_,code) => record("failure " + code));
view.on("did-navigate", (_, url) => {
  if (url.startsWith("data:") && decodeURIComponent(url).includes("Studio is unavailable")) {
    commits++; record("commit"); committed.resolve();
  } else record("other commit");
});
await sibling.loadURL("data:text/html,<textarea>other</textarea>");
if(sibling.isLoadingMainFrame()) await once(sibling, "did-stop-loading");
const run = sibling.executeJavaScriptInIsolatedWorld.bind(sibling);
sibling.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
  const result = await run(world,scripts);
  if(stage === "before" && scripts[0].code.includes("editRevision")) {
    release.resolve(); await committed.promise;
  }
  return result;
};
const flush = profile.cookies.flushStore.bind(profile.cookies);
profile.cookies.flushStore = async () => {
  flushes++; record("flush");
  if(stage === "during") { assert.equal(commits,0); release.resolve(); }
  else assert.equal(commits,1);
  await flush(); await committed.promise;
  record("flush complete");
};
open(); await pending.promise;
assert.ok(view.isLoadingMainFrame());
app.once("quit", (_,code) => {
  clearTimeout(deadline);
  record("quit " + code);
  assert.deepEqual([code,commits,flushes,prompts.length,notices.length,issue],[0,1,1,1,0,1]);
  assert.ok(a.isDestroyed() && b.isDestroyed());
  assert.equal(runtime.getState().quit.phase,"Terminated");
  console.log("PASS controlled", stage);
});
issue++; record("issue"); app.quit();
}).catch(e=>{ console.error(e); app.exit(4); });
