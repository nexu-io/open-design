// Run under Xvfb with a fresh --user-data-dir. The local Studio address is served here.
// --reporter=<file> can name a compiled copy of Studio's own reporter.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { initializeCloud } from "../dist/cloud.js";
import { cancelLeave, confirmLeave, guardClose, lockForLeave, navigateEditor, unlockEditor } from "../dist/close.js";
import { flushDrafts } from "../dist/draft-status.js";

const studio = "http://127.0.0.1:5173/";
const page = `<textarea id=tracked data-draft-tracked></textarea><textarea id=other></textarea>
  <iframe srcdoc="<textarea></textarea>"></iframe>`;
const compiled = process.argv.find(arg => arg.startsWith("--reporter="))?.slice(11);
const reporter = compiled && readFileSync(compiled, "utf8");
const root = app.getPath("userData");
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  initializeCloud(root, false).save("local");
  assert.equal(initializeCloud(root, false).current, "local");
  const server = createServer((request, response) => request.url === "/drafts.js"
    ? response.setHeader("Content-Type", "text/javascript").end(reporter)
    : response.setHeader("Content-Type", "text/html").end(page));
  server.listen(5173, "127.0.0.1");
  await once(server, "listening");
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  guardClose(win, runtime, () => win.destroy());
  let prompts = 0, choice = 0;
  dialog.showMessageBoxSync = (_, options) => {
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    prompts++;
    return choice;
  };
  const run = code => view.executeJavaScript(code);
  async function open(url = studio) {
    await win.loadURL(url);
    while (view.isLoadingMainFrame()) await sleep(5);
    prompts = choice = 0;
  }
  // The answer is page code, so each case can change it later.
  const answer = (status, flush = "async () => {}") =>
    run(`window.state = ${JSON.stringify({ revision: 0, ...status })};
      window.odDraftsV1 = { status: () => window.state, flush: ${flush} }; true`);
  const type = async (target, text = "private-marker-724") => {
    await run(`(${target}).focus()`);
    await view.insertText(text);
  };
  const expected = async (decision, count, mode) => {
    assert.equal(await confirmLeave(win, undefined, undefined, mode), decision);
    assert.equal(prompts, count);
  };

  // An older Studio has no answer. The shell keeps inspecting the page.
  await open();
  await expected("allow", 0);
  await type("other");
  await expected("cancel", 1);
  for (const bad of [{ state: "unknown" }, { state: "fine" }, { state: "saved", revision: -1 }, { state: "saved", text: "x" }]) {
    prompts = 0;
    await answer(bad);
    await expected("cancel", 1);
  }
  prompts = 0;
  await run("window.odDraftsV1 = { status() { throw Error('gone'); } }; true");
  await expected("cancel", 1);
  console.log("PASS older or broken Studio answers fall back to the page scan");

  // Studio vouches for its own text, never for a preview.
  await open();
  await answer({ state: "saved", revision: 3 });
  await type("tracked");
  await expected("allow", 0);
  await expected("allow", 0, "update");
  await type("frames[0].document.querySelector('textarea')");
  await expected("cancel", 1);
  console.log("PASS saved text closes without a question, preview text still asks");

  // Content the scan cannot see, such as an attachment.
  await open();
  await answer({ state: "unsaved" });
  await expected("cancel", 1);
  await expected("cancel", 1, "update");
  choice = 1;
  await expected("discard", 2);
  console.log("PASS unsaved content without text asks, update waits");

  await open();
  await answer({ state: "saving" }, "async () => { window.state = { state: 'saved', revision: 0 }; }");
  await expected("allow", 0);
  await answer({ state: "saving" }, "() => new Promise(() => {})");
  const started = performance.now();
  await expected("cancel", 1);
  assert.ok(performance.now() - started < 5000);
  await answer({ state: "saving" }, "async () => ({ state: 'saved', revision: 0 })");
  await expected("cancel", 2);
  prompts = 0;
  for (const mode of ["probe", "update"]) {
    await answer({ state: "unsaved" }, "async () => { window.state = null; }");
    await expected("cancel", 1, mode);
  }
  console.log("PASS a pending save is flushed first, a stalled or unconfirmed one asks in time");

  // A local copy survives a restart, not a different account.
  await open();
  await answer({ state: "saved", localOnly: true });
  await expected("allow", 0);
  assert.ok(await navigateEditor(win, () => true, () => view.reload(), { reason: "signIn" }));
  assert.equal(prompts, 0);
  await answer({ state: "saved", localOnly: true });
  assert.equal(await lockForLeave(win), undefined);
  assert.equal(prompts, 1);
  cancelLeave(win);
  unlockEditor(win);
  console.log("PASS a local copy counts for closing, not for switching accounts");

  // The answer goes stale between the first read and the locked window.
  await open();
  await answer({ state: "saved", revision: 1 });
  await run("addEventListener('beforeunload', () => { window.state = { state: 'saved', revision: 2 }; }); true");
  await expected("cancel", 1);
  await answer({ state: "saved", revision: 2 });
  const permission = await lockForLeave(win, undefined, true);
  assert.equal(permission?.decision, "allow");
  assert.ok(await permission.snapshot.current());
  unlockEditor(win);
  console.log("PASS a new edit invalidates the answer");

  await open("http://localhost:5173/");
  await answer({ state: "saved" });
  await type("other");
  await expected("cancel", 1);
  await open();
  await answer({ state: "saving" }, "() => new Promise(() => {})");
  const flushing = performance.now();
  await flushDrafts(view, 500);
  assert.ok(performance.now() - flushing < 1500);
  console.log("PASS other sites cannot answer, shutdown never waits for the page");

  if (reporter) {
    await open();
    const source = `import("${studio}drafts.js").then(m => { window.m = m; m.registerDraftSource({ workspace: true, status: () => "saved" }); })`;
    await run(source);
    await type("document.getElementById('tracked')");
    assert.equal((await run("window.odDraftsV1.status()")).state, "saved");
    await expected("allow", 0);
    await type("document.getElementById('other')");
    await expected("cancel", 1);
    await open();
    await run(source);
    win.show();
    view.focus();
    await run("document.getElementById('tracked').focus()");
    view.debugger.attach();
    await view.debugger.sendCommand("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    for (let i = 0; i < 100 && (await run("window.odDraftsV1.status()")).state !== "unsaved"; i++) await sleep(10);
    await expected("cancel", 1);
    await view.debugger.sendCommand("Input.insertText", { text: "ni" });
    view.debugger.detach();
    for (let i = 0; i < 100 && (await run("window.odDraftsV1.status()")).state !== "saved"; i++) await sleep(10);
    prompts = 0;
    await expected("allow", 0);
    console.log("PASS Studio's own reporter, including an unfinished composition");
  }
  // The real close path: the pending save finishes, then the window goes.
  await open();
  await answer({ state: "saving" }, "async () => { window.state = { state: 'saved', revision: 0 }; }");
  await type("tracked");
  const closed = once(win, "closed");
  win.close();
  await closed;
  assert.equal(prompts, 0);
  console.log("PASS closing saves first and asks nothing");
  server.close();
  runtime.appScope.dispose();
  console.log("PASS draft status");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
