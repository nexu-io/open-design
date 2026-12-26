// Load the shipping entry and its lock path. Only a local fixture document is reachable.
import { app, dialog, BrowserWindow, net } from "electron";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { snapshot } from "./children.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.OD_SMOKE_ROOT;
const mode = process.argv.at(-1);
app.setPath("userData", root);
dialog.showMessageBoxSync = () => 1;
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
    ({ url }, done) => done({ cancel: new URL(url).hostname !== "127.0.0.1" }));
});
const second = once(app, "second-instance");
if (mode === "secondary") {
  app.on("browser-window-created", () => app.exit(2));
  app.on("quit", () => { if (!app.hasSingleInstanceLock()) console.log("PASS secondary"); });
}
async function exercise(win) {
  const view = win.webContents;
  do { await once(view, "did-finish-load"); } while (!view.getURL().startsWith("data:"));
  assert.ok(app.hasSingleInstanceLock());
  const editor = async () => {
    await view.loadFile(fileURLToPath(new URL("../../editor-fixture.html", import.meta.url)));
    await view.executeJavaScript("ready.then(() => true)");
  };
  await editor();
  const read = () => view.executeJavaScript("field.value");
  if (mode === "restart") {
    assert.equal(await read(), "retained");
  } else {
    await view.executeJavaScript("field.focus()");
    await view.insertText("retained");
    assert.equal(await read(), "retained");
    // Wait for the editor's strict durable commit. Never expect an in-memory edit to survive SIGKILL.
    await view.executeJavaScript(`ready.then(db => new Promise((resolve, reject) => {
      const tx = db.transaction("drafts", "readwrite", {durability:"strict"});
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error);
      tx.objectStore("drafts").put(field.value, "current");
    }))`);
    await delay(Number(process.env.CHAOS_JITTER));
    if (mode === "main") {
      snapshot(app, root);
      writeFileSync(join(root, "chaos-committed"), "done");
      process.kill(process.pid, "SIGKILL");
      return;
    }
    if (mode === "dual") {
      writeFileSync(join(root, "chaos-ready"), "ready");
      await second;
      assert.equal(BrowserWindow.getAllWindows().length, 1);
    } else if (mode === "renderer") {
      const gone = once(view, "render-process-gone");
      const recovery = once(view, "did-finish-load");
      view.forcefullyCrashRenderer();
      await gone;
      await recovery;
      assert.ok(view.getURL().startsWith("data:"));
      await editor();
    } else {
      const server = createServer((_, res) => res.end("ready"));
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const probe = async () => assert.equal(await (await net.fetch("http://127.0.0.1:" + server.address().port)).text(), "ready");
      await probe();
      const find = () => app.getAppMetrics().find(m => mode === "gpu" ? m.type === "GPU" : m.serviceName === "network.mojom.NetworkService");
      const child = find();
      assert.ok(child && child.pid > 1 && child.pid !== process.pid);
      const gone = once(app, "child-process-gone");
      process.kill(child.pid, "SIGKILL");
      const [, details] = await gone;
      assert.equal(details.type, child.type);
      await delay(250);
      await probe();
      assert.ok(find() && find().pid !== child.pid);
      server.close();
    }
    assert.equal(await read(), "retained");
  }
  snapshot(app, root);
  assert.ok(win.isEnabled());
  app.once("quit", () => console.log("PASS process " + mode));
  app.quit();
}
if (mode !== "secondary") app.once("browser-window-created", (_, win) => {
  exercise(win).catch(e => { console.error(e); app.exit(1); });
});
await import("../../../dist/electron.js");
