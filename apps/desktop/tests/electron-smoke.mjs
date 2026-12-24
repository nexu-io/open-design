// Run with Electron after building. No account or external requests.
import { app, session, utilityProcess } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root);
mkdirSync(root, { recursive: true });
app.setPath("userData", root);
const first = !process.argv.includes("--restart");
app.on("ready", () => {
  const profile = session.fromPartition("persist:studio-v1");
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_, done) => done({ cancel: true }));
});
app.once("browser-window-created", (_, win) => {
  const view = win.webContents;
  const profile = view.session;
  void (async () => {
    do { await once(view, "did-finish-load"); } while (!view.getURL().startsWith("data:"));
    assert.ok(win.isVisible());
    assert.ok(view.getURL().startsWith("data:text/html"));
    assert.equal(await view.executeJavaScript("document.querySelector('a').href"), "https://open-design.ai/studio/");
    assert.equal(await view.executeJavaScript("typeof require"), "undefined");
    const { isAuthReturn, isStudioSite } = await import("../dist/studio.js");
    assert.ok(isAuthReturn("od://auth/callback?state=test", ["od"]));
    assert.ok(!isAuthReturn("od://auth/../callback", ["od"]));
    assert.ok(!isStudioSite("https://open-design.ai.attacker.invalid/studio/"));
    assert.ok(!isStudioSite("file:///etc/hosts"));
    if (process.env.OD_SHOTS) {
      const png = (await win.capturePage()).toPNG();
      writeFileSync(join(process.env.OD_SHOTS, "recovery.png"), png);
    }
    const url = "https://fixture.invalid";
    if (first) {
      await profile.cookies.set({ url, name: "fixture", value: "persist", expirationDate: Date.now()/1000 + 300 });
    } else {
      assert.equal((await profile.cookies.get({ url, name: "fixture" }))[0]?.value, "persist");
    }
    if (first) {
      const { stopChild } = await import("../dist/quit.js");
      const options = { env: {}, session: session.fromPartition("transfer") };
      const fork = path => utilityProcess.fork(fileURLToPath(new URL(path, import.meta.url)), [], options);
      const stubborn = fork("ignore-term.mjs");
      await once(stubborn, "message");
      await stopChild(stubborn, 100);
      console.log("PASS utility exit after ignored SIGTERM");
      const server = createServer((req, res) => {
        assert.equal(req.headers.cookie, undefined);
        res.setHeader("Set-Cookie", "unexpected=1");
        res.end("test download");
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const url = "http://127.0.0.1:" + server.address().port + "/";
      await options.session.cookies.set({ url, name: "fixture", value: "private" });
      const path = join(root, "fixture-download");
      rmSync(path, { force: true });
      const transfer = fork("../dist/download-worker.js");
      transfer.once("spawn", () => transfer.postMessage({ url, path }));
      assert.deepEqual(await once(transfer, "exit"), [0]);
      server.close();
      assert.equal(readFileSync(path, "utf8"), "test download");
      assert.equal((await options.session.cookies.get({ url, name: "unexpected" })).length, 0);
      console.log("PASS isolated download");
    }
    await view.loadFile(fileURLToPath(new URL("./editor-fixture.html", import.meta.url)));
    if (first) {
      view.debugger.attach();
      const data = { items: [], files: [join(root, "fixture-download")], dragOperationsMask: 1 };
      const saved = once(view, "page-title-updated");
      for (const type of ["dragEnter", "dragOver", "drop"]) {
        await view.debugger.sendCommand("Input.dispatchDragEvent", { type, x: 60, y: 60, data });
      }
      await saved;
      view.debugger.detach();
    }
    assert.equal(await view.executeJavaScript('document.querySelector("textarea").value'), "test download");
    console.log("PASS", first ? "file drop and draft save" : "draft restored");
    console.log("PASS", process.versions.electron, first ? "launch" : "restart", "offline recovery and navigation policy");
    if (first) {
      await view.executeJavaScript('window.onbeforeunload = () => false; true', true);
      const veto = once(view, "will-prevent-unload");
      win.close();
      await veto;
      assert.ok(!win.isDestroyed());
      await view.executeJavaScript('window.onbeforeunload = null');
      console.log("PASS unload veto");
    }
    win.close();
  })().catch(error => { console.error(error); app.exit(1); });
});
app.on("quit", () => console.log("quit"));
await import("../dist/electron.js");
