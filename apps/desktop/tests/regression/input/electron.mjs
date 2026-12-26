import { app, BrowserWindow, clipboard, ClipboardItem, dialog } from "electron";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { trackEdits } from "../../../dist/unsent.js";
import { confirmLeave } from "../../../dist/close.js";
import { registerEditor, prepareRestart } from "../../../dist/update-restart.js";

const root = process.env.OD_INPUT_ROOT;
const { rows, commit, results } = JSON.parse(readFileSync(join(root, "plan.json")));
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
app.setPath("downloads", root);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
app.on("window-all-closed", () => {});
dialog.showMessageBoxSync = (_, options) => options.cancelId;
const composition = { zh: "拼", ja: "かな", ko: "한" };
async function draft({ kind, guard }, flow) {
  const win = new BrowserWindow({ show: false, webPreferences: { spellcheck: false } });
  try {
    const view = win.webContents;
    trackEdits(view);
    const run = code => view.executeJavaScript(code);
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      '<textarea></textarea><div contenteditable></div><aside></aside><input>' +
      (kind === "frame" ? '<iframe srcdoc="<textarea></textarea>"></iframe>' : "")));
    const selector = ({
      frame: 'frames[0].document.querySelector("textarea")',
      shadow: 'document.querySelector("aside").attachShadow({mode:"open"}).appendChild(document.createElement("textarea"))',
      multiple: 'document.querySelector("input")', rich: 'document.querySelector("div")', image: 'document.querySelector("div")',
    })[kind] ?? 'document.querySelector("textarea")';
    await run('window.field = ' + selector + '; field.focus()');
    if (kind === "rich") await view.executeJavaScriptInIsolatedWorld(999, [{code: `
      window.initial=document.querySelector("div");
      window.trace=[];
      for(const type of ["input","beforeinput","paste"]) window.addEventListener(type,e=>trace.push([type,e.isTrusted,e.target.tagName,e.target===initial,e.target.isContentEditable]),true);
      true`}]);
    let expected = "草稿";
    let read = "field.value";
    if (kind in composition) {
      expected = composition[kind];
      await run('window.composing=false; field.addEventListener("compositionupdate",()=>window.composing=true); field.addEventListener("compositionend",()=>window.composing=false); true');
      win.show(); win.focus(); view.focus();
      view.debugger.attach();
      await view.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
      await run("field.focus()");
      await view.debugger.sendCommand("Input.imeSetComposition", { text: expected, selectionStart: 1, selectionEnd: 1 });
      if (!await run("window.composing")) throw Error("composition");
    } else if (kind === "file") {
      await run('field.ondrop=e=>{e.preventDefault();window.files=[...e.dataTransfer.files]}; const dt=new DataTransfer();dt.items.add(new File(["file"],"附件.txt"));field.dispatchEvent(new DragEvent("drop",{dataTransfer:dt}))');
      read = "window.files[0].name";
      expected = "附件.txt";
    } else if (["image", "rich", "large"].includes(kind)) {
      if (kind === "large") {
        expected = "文".repeat(1048576);
        await clipboard.writeText(expected);
      } else {
        const image = '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">';
        await clipboard.write([new ClipboardItem({ "text/html": kind === "image" ? image : "<b>草稿</b>" })]);
        read = kind === "image" ? 'field.querySelector("img")?.tagName' : 'field.querySelector("b")?.textContent';
        if (kind === "image") expected = "IMG";
      }
      view.paste();
      for (let i = 0; i < 100 && !await run(read); i++) await delay(25);
    } else {
      if (kind === "space") expected = "   ";
      await view.insertText(expected);
      if (kind === "undo") { view.undo(); expected = ""; }
      if (kind === "multiple") await run('document.querySelector("textarea").focus()');
    }
    if (await run(read) !== expected) throw Error("fixture");
    if (guard) await view.executeJavaScript('window.addEventListener("beforeunload", e => {e.preventDefault(); e.returnValue=true})', true);
    if (kind === "rich") console.log("rich probe", await run("[field.isContentEditable,field.innerText.length,field.offsetHeight,field.checkVisibility()]"),
      JSON.stringify(await view.executeJavaScriptInIsolatedWorld(999, [{ code: `[window.trace,window.hasUnsent(),initial.isConnected,initial.isContentEditable,initial.innerText.length,initial.innerText.trim().length,initial.offsetWidth,initial.offsetHeight,initial.matches("[contenteditable]"),initial.checkVisibility({opacityProperty:true,visibilityProperty:true}),window.editRevision(),document.activeElement.tagName]` }])));
    let allowed;
    if (flow === "update") {
      const runtime = { getState: () => ({ session: { phase: "Active" }, boot: {}, quit: { phase: "Idle" } }),
        shellStore: { checkpointWal: () => ({ busy: false }) } };
      registerEditor(runtime, { win, switching: () => false, idle: () => true });
      allowed = await prepareRestart(runtime, win, async () => () => {}, () => {});
    } else allowed = await confirmLeave(win) === "allow";
    if (allowed !== ["space", "undo"].includes(kind)) return allowed ? "allowed with content" : "blocked empty editor";
    if (await run(read) !== expected) return "editor contents changed";
  } finally { win.destroy(); }
}

import { config, link, drag } from "./local.mjs";
import { filename, transfer } from "./download.mjs";
import { startup, login, layout, picture } from "./native.mjs";
const handlers = { startup, login, layout, picture, draft, config, link, drag, filename, transfer };
app.whenReady().then(async () => {
  for (const { assertion, ...row } of rows) {
    const start = performance.now();
    function record(status, reason) {
      appendFileSync(results, JSON.stringify({ ...row, v: 1, commit, status, reason, attempt: 1,
        ms: Math.round(performance.now() - start), steps: [{ name: row.axes.group, status, assertion, shot: null }] }) + "\n");
    }
    const timer = setTimeout(() => { record("blocked", "case timeout"); app.exit(2); }, 20000);
    try {
      const reason = await handlers[row.axes.group](row.axes, row.flow, root);
      record(reason ? "fail" : "pass", reason);
    } catch (error) {
      record("blocked", ["fixture","composition"].includes(error.message) ? error.message + " input missing" : "fixture error " + error.name + " " + (error.stack?.match(/[\w-]+\.mjs:\d+/)?.[0] ?? ""));
    } finally { clearTimeout(timer); }
  }
  app.exit(0);
}).catch(() => app.exit(2));
