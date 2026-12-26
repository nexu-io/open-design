import { createDownloadPart, publishDownload, removePart } from "@open-design/desktop-adapters";
// Run with Electron after building. No account or external requests.
import { app, session, utilityProcess, dialog } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root);
mkdirSync(root, { recursive: true });
app.setPath("userData", root);
const first = !process.argv.includes("--restart");
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, ({ url }, done) => done({ cancel: new URL(url).hostname !== "127.0.0.1" }));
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
    const { isStudioSite } = await import("../dist/studio.js");
    assert.ok(!isStudioSite("https://open-design.ai.attacker.invalid/studio/"));
    assert.ok(!isStudioSite("file:///etc/hosts"));
    if (process.env.OD_SHOTS) {
      const png = (await win.capturePage()).toPNG();
      writeFileSync(join(process.env.OD_SHOTS, "recovery.png"), png);
    }
    for (const path of [
      "/", "/pricing", "/studio-other", "/studio/auth/login",
      "/studio/%61uth/login", "/studio//auth/login", "/studio/../news",
    ]) assert.equal(isStudioSite("https://open-design.ai" + path), false, path);
    assert.ok(isStudioSite("https://open-design.ai/studio/project"));
    assert.ok(isStudioSite("https://apps.open-design.ai/project"));
    assert.ok(!isStudioSite("https://apps.open-design.ai/auth/login"));

    if (!first) {
      const cookies = await profile.cookies.get({ url: "http://127.0.0.1/studio/", name: "om_session" });
      assert.equal(cookies.length, 1);
      assert.equal(cookies[0].value, "fixture");
      assert.ok(cookies[0].httpOnly && !cookies[0].session);
      console.log("PASS persistent test login after restart");
    }
    if (first) {
      const { loginSmoke } = await import("./login-smoke.mjs");
      await loginSmoke(profile, process.argv.includes("--crash-login"));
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
      const part = await createDownloadPart(path);
      try {
        const transfer = fork("../dist/download-worker.js");
        transfer.once("spawn", () => transfer.postMessage({ url, ...part }));
        assert.deepEqual(await once(transfer, "exit"), [0]);
        await publishDownload(part, path);
      } finally { await removePart(part); }
      const { overwriteSmoke } = await import("./download-smoke.mjs");
      await overwriteSmoke(root, url);
      server.close();
      assert.equal(readFileSync(path, "utf8"), "test download");
      assert.equal((await options.session.cookies.get({ url, name: "unexpected" })).length, 0);
      console.log("PASS isolated download");
    }
    await view.loadFile(fileURLToPath(new URL("./editor-fixture.html", import.meta.url)));
    await view.executeJavaScript("ready.then(() => true)");
    if (first) {
      view.debugger.attach();
      const data = { items: [], files: [join(root, "fixture-download")], dragOperationsMask: 1 };
      const saved = once(view, "page-title-updated");
      for (const type of ["dragEnter", "dragOver", "drop"]) {
        await view.debugger.sendCommand("Input.dispatchDragEvent", { type, x: 60, y: 60, data });
      }
      const [, title] = await saved;
      assert.equal(title, "saved");
      if (process.argv.includes("--crash-draft")) process.kill(process.pid, "SIGKILL");
      view.debugger.detach();
    }
    assert.equal(await view.executeJavaScript('document.querySelector("textarea").value'), "test download");
    console.log("PASS", first ? "file drop and draft save" : "draft restored");
    console.log("PASS", process.versions.electron, first ? "launch" : "restart", "offline recovery and navigation policy");
    if (first) {
      await view.executeJavaScript('window.onbeforeunload = () => { const until = performance.now() + 1400; while (performance.now() < until) {} return false; }; true', true);
      let prompts = 0;
      const canceled = Promise.withResolvers();
      dialog.showMessageBoxSync = (_, options) => {
        assert.equal(options.cancelId, 0);
        canceled.resolve();
        return prompts++ === 0 ? 0 : 1;
      };
      app.quit();
      win.close();
      await canceled.promise;
      assert.ok(!win.isDestroyed());
      assert.equal(prompts, 1);
      await view.executeJavaScript("window.onbeforeunload = () => false; true", true);
      if (process.platform === "darwin") {
        for (const event of ["activate", "open-url"]) {
          const hidden = once(win, "hide");
          win.close();
          await hidden;
          assert.ok(!win.isDestroyed() && !win.isVisible());
          const shown = once(win, "show");
          app.emit(event, { preventDefault() {} }, "opendesign-next://open");
          await shown;
          assert.equal(view.session, profile);
          assert.equal(await view.executeJavaScript('document.querySelector("textarea").value'), "test download");
        }
        console.log("PASS last window retained session and draft across Dock and link activation");
      }
      const closed = once(win, "closed");
      app.quit();
      await closed;
      assert.equal(prompts, process.platform === "darwin" ? 4 : 2);
      console.log("PASS cancel then discard unsaved changes");
      return;
    }
    dialog.showMessageBoxSync = () => 1;
    app.quit();
  })().catch(error => { console.error(error); app.exit(1); });
});
app.on("quit", () => console.log("quit"));
await import("../dist/electron.js");
