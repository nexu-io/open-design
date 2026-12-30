// Run once per mode under Xvfb with a fresh OD_SMOKE_ROOT.
import { app, BrowserWindow, clipboard, dialog } from "electron";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { confirmLeave, guardClose } from "../dist/close.js";

const mode = process.argv.at(-1);
app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  guardClose(win, runtime, () => win.destroy());
  let prompts = 0;
  const prompted = Promise.withResolvers();
  dialog.showMessageBoxSync = (_, options) => {
    prompts++;
    prompted.resolve();
    return prompts === 1 ? options.cancelId : 1;
  };
  await win.loadURL("data:text/html," + encodeURIComponent(`
    <textarea>initial</textarea><input><div contenteditable></div>
    <iframe srcdoc="<textarea></textarea>"></iframe>`));
  // loadURL settles before loading stops, and leaving a loading page always asks.
  if (view.isLoadingMainFrame()) await once(view, "did-stop-loading");
  const run = code => view.executeJavaScript(code);
  const input = async target => {
    await run(`(${target}).focus()`);
    await view.insertText("private-marker-724");
    assert.ok(await run(`(${target}.value ?? ${target}.textContent).includes('private-marker-724')`));
  };
  if (mode === "synthetic" || mode === "synthetic-frame") {
    const target = mode === "synthetic" ? "window" : "frames[0]";
    const revision = () => view.executeJavaScriptInIsolatedWorld(999, [{ code: "window.editRevision(true)" }]);
    const initial = await revision();
    await run(`
      const child = ${target};
      const fire = () => {
        for (const type of ["input", "beforeinput", "paste"]) {
          child.document.querySelector("textarea").dispatchEvent(new child.Event(type, { bubbles: true }));
        }
      };
      window.addEventListener("beforeunload", fire);
      for (let i = 0; i < 100; i++) fire();
      true`);
    assert.equal(await revision(), initial);
    const closed = once(win, "closed");
    app.quit();
    await closed;
    assert.equal(prompts, 0);
  } else if (["drop", "composition", "undo"].includes(mode)) {
    const revision = () => view.executeJavaScriptInIsolatedWorld(999, [{ code: "window.editRevision(true)" }]);
    win.show();
    view.focus();
    const { x, y } = await run(`
      const field = document.querySelector("textarea");
      field.focus();
      const rect = field.getBoundingClientRect();
      window.seen = [];
      for (const type of ["beforeinput", "input", "drop", "compositionstart"]) {
        field.addEventListener(type, event => { if (event.isTrusted) seen.push(event.inputType || type); });
      }
      ({ x: rect.x + 10, y: rect.y + 10 })`);
    if (mode === "undo") await view.insertText("extra");
    const before = await revision();
    view.debugger.attach();
    if (mode === "composition") {
      await view.debugger.sendCommand("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    } else if (mode === "drop") {
      const data = { items: [{ mimeType: "text/plain", data: "drop-text" }], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"]) {
        await view.debugger.sendCommand("Input.dispatchDragEvent", { type, x, y, data });
      }
    } else view.undo();
    view.debugger.detach();
    const expected = { drop: "drop", composition: "compositionstart", undo: "historyUndo" }[mode];
    for (let i = 0; i < 100 && !(await run("seen")).includes(expected); i++) await tick();
    assert.ok((await run("seen")).includes(expected), JSON.stringify(await run("seen")));
    assert.ok(await revision() > before);
    assert.equal(await confirmLeave(win), "cancel");
    assert.equal(prompts, 1);
  } else if (mode === "paste" || mode === "beforeinput") {
    await run(`
      const host = document.querySelector("div");
      host.innerHTML = "<p><br></p>";
      host.focus();
      getSelection().collapse(host.firstChild, 0);
      document.addEventListener("${mode}", event => {
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        host.firstChild.textContent = "private-marker-724";
        document.title = "intercepted";
      }, true);
      host.oninput = () => { document.title = "unexpected input"; };
      true`);
    const intercepted = once(view, "page-title-updated");
    if (mode === "paste") {
      clipboard.writeText("fixture");
      view.paste();
    } else view.sendInputEvent({ type: "char", keyCode: "x" });
    await intercepted;
    assert.equal(await run("document.title"), "intercepted");
    assert.equal(await confirmLeave(win), "cancel");
    assert.ok(await run("host.innerText.includes('private-marker-724')"));
    await run("host.textContent = ''");
    assert.equal(await confirmLeave(win), "allow");
    assert.equal(prompts, 1);
  } else if (mode === "frame-sandbox" || mode === "frame-cross-origin") {
    const preview = createServer((_, res) => res.setHeader("Content-Type", "text/html").end("<p>Preview</p>"));
    preview.listen(0, "127.0.0.1");
    await once(preview, "listening");
    const attrs = mode === "frame-sandbox" ? 'sandbox="allow-scripts" srcdoc="<p>Preview</p>"'
      : `src="http://127.0.0.1:${preview.address().port}/"`;
    const parent = createServer((_, res) => res.setHeader("Content-Type", "text/html").end(`<iframe ${attrs}></iframe>`));
    parent.listen(0, "127.0.0.1");
    await once(parent, "listening");
    await win.loadURL("http://127.0.0.1:" + parent.address().port);
    assert.ok(await run("document.querySelector('iframe').contentDocument === null"));
    assert.ok(await view.mainFrame.frames[0].executeJavaScript("document.body.innerText === 'Preview'"));
    assert.equal(await confirmLeave(win), "allow");
    assert.equal(prompts, 0);
    parent.close();
    preview.close();
  } else if (mode === "frame-nested") {
    await run(`new Promise(resolve => {
      const inner = frames[0].document.createElement("iframe");
      inner.onload = () => resolve(true);
      inner.srcdoc = "<textarea></textarea>";
      frames[0].document.body.append(inner);
    })`);
    await input("frames[0].frames[0].document.querySelector('textarea')");
    assert.equal(await confirmLeave(win), "cancel");
    assert.equal(prompts, 1);
  } else if (mode === "frame-controls") {
    await run(`const child = frames[0].document;
      child.body.innerHTML = '<form name="querySelectorAll"></form><input value="initial">' +
        '<textarea>initial</textarea><div contenteditable><br></div><input type="search">';
      document.body.insertAdjacentHTML("beforeend", '<form name="querySelectorAll"></form>');
      true`);
    assert.equal(await confirmLeave(win), "allow");
    await input("child.querySelector('input[type=search]')");
    assert.equal(await confirmLeave(win), "allow");
    await input("child.querySelector('input')");
    assert.equal(await confirmLeave(win), "cancel");
    await run("child.querySelector('input').value = 'initial'");
    await input("child.querySelector('div')");
    assert.equal(await confirmLeave(win), "discard");
    assert.equal(prompts, 2);
  } else if (mode === "frame-open") {
    await run(`const child = frames[0].document;
      child.open();
      child.write("<textarea></textarea>");
      child.close();`);
    await input("frames[0].document.querySelector('textarea')");
    assert.equal(await confirmLeave(win), "cancel");
    assert.equal(prompts, 1);
  } else if (mode === "frame-early") {
    const image = Promise.withResolvers();
    const server = createServer((req, res) => {
      if (req.url === "/hold") return image.resolve(res);
      res.setHeader("Content-Type", "text/html").end(req.url === "/child"
        ? '<textarea></textarea><img src="/hold">' : '<iframe></iframe>');
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await win.loadURL("http://127.0.0.1:" + server.address().port);
    await run(`const frame = document.querySelector("iframe");
      frame.focus();
      window.loaded = false;
      frame.onload = () => { window.loaded = true; };
      frame.src = "/child";`);
    const response = await image.promise;
    const child = view.mainFrame.frames[0];
    await child.executeJavaScript("document.querySelector('textarea').focus()");
    await view.insertText("private-marker-724");
    assert.ok(await child.executeJavaScript("!parent.loaded && document.querySelector('textarea').value === 'private-marker-724'"));
    const loaded = once(view, "did-stop-loading");
    response.end();
    await loaded;
    server.close();
    assert.equal(await confirmLeave(win), "cancel");
    assert.equal(prompts, 1);
  } else if (mode === "early") {
    const image = Promise.withResolvers();
    const server = createServer((req, res) => {
      if (req.url === "/hold") image.resolve(res);
      else res.setHeader("Content-Type", "text/html").end('<textarea></textarea><script>document.querySelector("textarea").focus()</script><img src="/hold">');
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const ready = once(view, "dom-ready");
    const loaded = win.loadURL("http://127.0.0.1:" + server.address().port);
    const [response] = await Promise.all([image.promise, ready]);
    assert.ok(view.isLoadingMainFrame());
    await view.insertText("private-marker-724");
    response.end();
    await loaded;
    server.close();
    assert.ok(await run("document.querySelector('textarea').value === 'private-marker-724'"));
    assert.equal(await confirmLeave(win), "cancel");
    assert.equal(prompts, 1);
  } else if (mode === "filters") {
    await run(`const field = document.querySelector('textarea');
      field.value = 'programmatic';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      window.hasUnsent = () => true; true;`);
    assert.equal(await confirmLeave(win), "allow");
    for (const attrs of ['type=password', 'type=search', 'role=searchbox', 'placeholder=Search',
      'autocomplete=current-password', 'autocomplete=new-password', 'autocomplete=one-time-code', 'type=text']) {
      await run(`document.body.innerHTML = '<input ${attrs}>'`);
      await input("document.querySelector('input')");
      if (attrs === "type=text") {
        for (const key of ["readOnly", "disabled", "hidden"]) {
          await run(`document.querySelector('input').${key} = true`);
          assert.equal(await confirmLeave(win), "allow", key);
          await run(`document.querySelector('input').${key} = false`);
        }
        await run("document.querySelector('input').value = ''");
      }
      assert.equal(await confirmLeave(win), "allow", attrs);
    }
    assert.equal(prompts, 0);
    view.executeJavaScriptInIsolatedWorld = () => new Promise(() => {});
    for (const choice of ["cancel", "discard"]) {
      assert.equal(await confirmLeave(win, performance.now() + 50), choice);
    }
    assert.equal(prompts, 2);
  } else {
    const target = mode.includes("frame") ? "frames[0].document.querySelector('textarea')" :
      mode.includes("rich") ? "document.querySelector('div')" : "document.querySelector('input')";
    const dirty = !mode.includes("clean");
    if (dirty) {
      await input(target);
      await run("window.hasUnsent = () => false; true");
    }
    if (mode.includes("both")) await view.executeJavaScript("window.onbeforeunload = () => false; true", true);
    const leave = () => mode.startsWith("quit") ? app.quit() : win.close();
    const closed = once(win, "closed");
    if (dirty) {
      leave();
      await Promise.race([prompted.promise, closed]);
      await tick();
      assert.equal(prompts, 1);
      assert.ok(!win.isDestroyed());
      assert.ok(await run(`(${target}.value ?? ${target}.textContent).includes('private-marker-724')`));
    }
    leave();
    await closed;
    assert.equal(prompts, dirty ? 2 : 0);
  }
  runtime.appScope.dispose();
  console.log("PASS unsent", mode);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
