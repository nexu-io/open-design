// Run with Electron after building, twice with the same isolated OD_SMOKE_ROOT to cover restart.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, clipboard, ClipboardItem, Menu, session, shell } from "electron";
import { attachContextMenu, configureSpelling } from "../dist/context-menu.js";
import { attachDownloads } from "../dist/downloads.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
let downloads = 0, externalRequests = 0;
function blockExternal(_details, done) {
  externalRequests++;
  done({ cancel: true });
}
app.on("session-created", profile => {
  profile.on("spellcheck-dictionary-download-begin", () => downloads++);
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, blockExternal);
});
configureSpelling();
app.whenReady().then(async () => {
  const profile = session.fromPartition("persist:menu-test");
  for (const partition of ["transfer", "offline", "login-test"]) {
    const memory = session.fromPartition(partition, { cache: false });
    assert.equal(memory.spellCheckerEnabled, process.platform === "darwin");
  }
  const html = `<base href="https://open-design.ai/studio/"><style>*{margin:0}body>*{display:block;width:200px;height:40px}</style>
    <textarea>edit me</textarea>
    <a href="https://example.org/">external</a>
    <a href="/studio/project">internal</a>
    <a href="/pricing?plan=pro&code=discard">pricing</a>
    <a oncontextmenu="event.preventDefault()" href="https://example.org/">custom</a>
    <canvas></canvas><img src="https://open-design.ai/test.svg"><p>select me</p>
    <iframe sandbox="allow-same-origin" srcdoc="<body style='margin:0'><a href='https://example.org/'><img src='https://open-design.ai/test.svg'></a>"></iframe>`;
  const server = createServer((req, res) => {
    if (req.url === "/test.svg") {
      res.setHeader("Content-Type", "image/svg+xml");
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>');
    } else {
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/";
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, ({ url }, done) => {
    if (url === "https://open-design.ai/test.svg") done({ redirectURL: local + "test.svg" });
    else if (url.startsWith(local)) done({});
    else blockExternal({}, done);
  });
  const mac = process.platform === "darwin";
  const win = new BrowserWindow({ show: mac, webPreferences: { session: profile, spellcheck: process.platform === "darwin" } });
  const view = win.webContents;
  attachDownloads(win, [], {});
  attachContextMenu(win, false, []);
  let menu, context;
  Menu.prototype.popup = function () { menu = this.items.filter(item => item.type !== "separator"); };
  const opened = [];
  shell.openExternal = async url => { opened.push(url); };
  await view.loadURL(local);
  // Substitute only the top-level source URL as in payment-smoke.mjs.
  view.getURL = () => "https://open-design.ai/studio/";
  if (mac) {
    await view.executeJavaScript("Object.assign(document.querySelector('textarea'), {lang:'en-US', spellcheck:true}); true");
    win.focus();
  }
  view.focus();
  await delay(150);
  if (mac) {
    for (let i = 0; i < 100 && !(win.isFocused() && view.isFocused()); i++) await delay(20);
    assert.ok(win.isVisible() && win.isFocused() && view.isFocused());
  }
  const rightClick = async (index, expectMenu = true) => {
    menu = undefined;
    const { x, y } = await view.executeJavaScript(`(() => {
      const r = document.body.children[${index}].getBoundingClientRect();
      return {x: Math.round(r.left + 10), y: Math.round(r.top + 10)};
    })()`);
    const ready = expectMenu ? once(view, "context-menu", { signal: AbortSignal.timeout(3000) }) : undefined;
    for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, button: "right", x, y, clickCount: 1 });
    if (ready) [, context] = await ready;
    else await delay(150);
    return menu?.map(item => item.label) ?? [];
  };
  const run = code => view.executeJavaScript(code);
  const click = async label => {
    const item = menu.find(item => item.label === label);
    assert.ok(item?.enabled, label);
    item.click();
    await delay(75);
  };
  await run("document.querySelector('textarea').focus()");
  assert.deepEqual(await rightClick(0), ["Undo", "Redo", "Cut", "Copy", "Paste", "Paste as Plain Text", "Select All"]);
  assert.equal(profile.spellCheckerEnabled, process.platform === "darwin");
  await click("Select All");
  const text = "document.querySelector('textarea').value";
  for (const [label, expected] of [["Copy", "edit me"], ["Cut", ""], ["Undo", "edit me"], ["Redo", ""],
    ["Paste", "edit me"], ["Paste as Plain Text", "plain"]]) {
    if (label === "Paste as Plain Text") {
      await run("document.querySelector('textarea').select()");
      await clipboard.write([new ClipboardItem({ "text/plain": "plain", "text/html": "<b>formatted</b>" })]);
    }
    await rightClick(0);
    await click(label);
    assert.equal(await run(text), expected, label);
    if (label === "Copy" || label === "Cut") assert.equal(await clipboard.readText(), "edit me");
  }
  if (mac) {
    const checkWord = async () => {
      await run("document.querySelector('textarea').select()");
      await view.insertText("wrod ");
      for (let attempt = 0; attempt < 25; attempt++) {
        // A cold NSSpellServer may ignore insertText. Deliver one keyboard edit
        // only if the OS has not marked a word, never to retry a menu failure.
        if (attempt === 10) {
          assert.ok(win.isFocused() && view.isFocused());
          await run("document.querySelector('textarea').select()");
          for (const keyCode of "wrod ") {
            view.sendInputEvent({ type: "char", keyCode });
            await delay(50);
          }
        }
        await delay(200);
        const labels = await rightClick(0);
        if (!context.misspelledWord) continue;
        assert.equal(context.misspelledWord, "wrod");
        const suggestions = context.dictionarySuggestions.slice(0, 5);
        assert.deepEqual(labels.slice(0, suggestions.length + 1), [...suggestions, "Add to Dictionary"]);
        return suggestions;
      }
      assert.fail("macOS did not flag wrod after keyboard input");
    };
    const [replacement] = await checkWord();
    assert.ok(replacement, "replacement requires a native suggestion");
    await click(replacement);
    assert.equal((await run(text)).trim(), replacement);
    await checkWord();
    const added = [];
    profile.addWordToSpellCheckerDictionary = word => { added.push(word); return true; };
    await click("Add to Dictionary");
    assert.deepEqual(added, ["wrod"]);
  }
  const link = mac ? ["Copy", "Copy Link"] : ["Copy Link"];
  assert.deepEqual(await rightClick(1), [...link, "Open in Browser"]);
  await click("Open in Browser");
  assert.deepEqual(await rightClick(2), link);
  assert.deepEqual(await rightClick(3), [...link, "Open in Browser"]);
  await click("Copy Link");
  assert.equal(await clipboard.readText(), "https://open-design.ai/pricing?plan=pro");
  await click("Open in Browser");
  assert.deepEqual(opened, ["https://example.org/", "https://open-design.ai/pricing?plan=pro"]);
  assert.deepEqual(await rightClick(4, false), []);
  assert.deepEqual(await rightClick(5, false), []);
  assert.deepEqual(await rightClick(6), ["Copy Image", "Save Image As…"]);
  await click("Copy Image");
  assert.ok(await clipboard.has("image/png"));
  // Electron uses the real loopback document as the download initiator.
  // Mirror the Studio URL supplied by view.getURL for both redirect cases.
  const studioInitiator = (_, item) => {
    assert.equal(item.getInitiatorOrigin(), new URL(local).origin);
    item.getInitiatorOrigin = () => new URL(view.getURL()).origin;
  };
  profile.prependOnceListener("will-download", studioInitiator);
  const saved = once(profile, "will-download", { signal: AbortSignal.timeout(3000) });
  let allowed = false;
  profile.once("will-download", event => {
    allowed = !event.defaultPrevented;
    event.preventDefault();
  });
  menu[1].click();
  const [, , source] = await saved;
  assert.equal(source, view);
  assert.equal(allowed, false); // Final HTTP URL denied by attachDownloads.
  // Present the same loopback response as an allowed same-origin URL to
  // will-download. Chromium still writes the actual response to disk.
  const path = join(process.env.OD_SMOKE_ROOT, "saved.svg");
  profile.prependOnceListener("will-download", studioInitiator);
  profile.prependOnceListener("will-download", (_, item) => {
    assert.equal(item.getURL(), local + "test.svg");
    item.getURL = () => "https://open-design.ai/test.svg";
  });
  const completed = new Promise((resolve, reject) => {
    profile.once("will-download", (event, item) => {
      if (event.defaultPrevented) return reject(Error("eligible image blocked"));
      item.setSavePath(path);
      item.once("done", (_, state) => resolve(state));
    });
  });
  await rightClick(6);
  await click("Save Image As…");
  assert.equal(await completed, "completed");
  assert.match(readFileSync(path, "utf8"), /<rect/);
  await view.executeJavaScript("getSelection().selectAllChildren(document.querySelector('p'))");
  assert.deepEqual(await rightClick(7), ["Copy"]);
  await click("Copy");
  assert.equal(await clipboard.readText(), "select me");
  await run("getSelection().removeAllRanges()");
  view.once("context-menu", (_, params) => assert.notEqual(params.frame, view.mainFrame));
  assert.deepEqual(await rightClick(8), ["Copy Image", "Copy Link"]);
  assert.equal(downloads, 0);
  assert.equal(externalRequests, 0);
  server.close();
  win.destroy();
  assert.equal(view.listenerCount("context-menu"), 0);
  console.log("PASS context menu: edit, links, pricing, preventDefault, canvas, image copy, denied redirect, saved image, selection, sandbox, zero dictionary or external requests, cleanup");
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
