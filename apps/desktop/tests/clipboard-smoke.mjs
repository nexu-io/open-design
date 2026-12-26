// Run after building with Node under an isolated Xvfb display. Uses the real system clipboard.
// ELECTRON_BIN=/path/to/electron node apps/desktop/tests/clipboard-smoke.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

if (!process.versions.electron) {
  const root = mkdtempSync(join(tmpdir(), "clipboard-"));
  const key = join(root, "fixture.key");
  const cert = execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048",
    "-days", "1", "-keyout", key, "-subj", "/CN=open-design.ai",
    "-addext", "subjectAltName=DNS:open-design.ai,DNS:other.test"], { stdio: ["ignore", "pipe", "ignore"] });
  const pin = createHash("sha256").update(new X509Certificate(cert).publicKey
    .export({ type: "spki", format: "der" })).digest("base64");
  const server = createServer({ cert, key: readFileSync(key) }, (req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html><button style="position:fixed;top:0;left:0;width:150px;height:60px">Copy</button>
      ${req.url === "/studio/" ? ["", 'sandbox="allow-scripts"'].map((sandbox, i) =>
        `<iframe ${sandbox} allow="clipboard-write *" src="/studio/frame${i}"
          style="position:fixed;left:0;top:${100 + i * 100}px;height:80px"></iframe>`).join("") : ""}`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const dest = "127.0.0.1:" + server.address().port;
  const child = spawn(process.env.ELECTRON_BIN ?? "electron", [
    "--no-proxy-server", "--use-fake-device-for-media-stream",
    "--host-resolver-rules=MAP open-design.ai:443 " + dest + ", MAP other.test:443 " + dest + ", MAP * ~NOTFOUND",
    "--ignore-certificate-errors-spki-list=" + pin, fileURLToPath(import.meta.url),
  ], { stdio: ["ignore", "pipe", "inherit"], killSignal: "SIGKILL", env: { ...process.env, OD_SMOKE_ROOT: root }, timeout: 30000 });
  let out = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { out += chunk; });
  const [code, signal] = await once(child, "close");
  process.stdout.write(out);
  server.close();
  assert.equal(signal, null);
  assert.equal(child.killed, false);
  assert.equal(code, 0);
  assert.equal(out.match(/^PASS .+/gm)?.length, 3);
} else {
  const { app, clipboard, nativeImage, session } = await import("electron");
  app.setPath("userData", process.env.OD_SMOKE_ROOT);
  app.once("browser-window-created", (_, win) => {
    const view = win.webContents;
    async function click(mode, target = win, frame = target.webContents.mainFrame, y = 50) {
      target.show();
      target.focus();
      target.webContents.focus();
      await clipboard.writeText("sentinel");
      await frame.executeJavaScript(`window.result = null;
        document.querySelector("button").onclick = async event => {
          if (!event.isTrusted || !navigator.userActivation.isActive) return;
          try {
            const c = navigator.clipboard;
            const mode = "${mode}";
            if (mode === "link") await c.writeText("https://example.test/share");
            else if (mode === "prompt") await c.writeText("提示词🚀");
            else if (mode === "copy") {
              const t = document.createElement("textarea");
              document.body.append(t);
              t.value = "copy";
              t.select();
              if (!document.execCommand("copy")) throw Error();
            } else if (mode === "read") await c.read();
            else if (mode === "readText") await c.readText();
            else if (mode === "camera") await navigator.mediaDevices.getUserMedia({ video: true });
            else if (mode === "geo") await new Promise((ok, fail) => navigator.geolocation.getCurrentPosition(ok, fail));
            else if (mode === "notifications") { window.result = await Notification.requestPermission(); return; }
            else {
              const canvas = document.createElement("canvas");
              canvas.width = 3; canvas.height = 2;
              canvas.getContext("2d").fillRect(0, 0, 3, 2);
              const blob = mode === "image/png" ? await new Promise(ok => canvas.toBlob(ok)) :
                new Blob([mode === "text/html" ? "<b>fixture</b>" : "plain"], { type: mode });
              await c.write([new ClipboardItem({ [mode]: blob })]);
            }
            window.result = "ok";
          } catch (error) { window.result = error.name || error.code; }
        }; void 0`);
      // Avoid macOS traffic lights and wait for the window to become key before trusted input.
      for (let n = 0; n < 100 && !target.isFocused(); n++) await delay(20);
      assert.ok(target.isFocused(), "clipboard window must be focused");
      if (process.platform === "darwin") {
        // A key NSWindow can still be presenting the old document. Confirm the
        // new top-level frame has focus and a painted target before one click.
        const ready = await target.webContents.executeJavaScript(`
          new Promise(resolve => {
            const deadline = performance.now() + 2000;
            function inspect() {
              const hit = document.elementFromPoint(115, ${y});
              if (document.hasFocus() && hit?.tagName === "${frame === target.webContents.mainFrame ? "BUTTON" : "IFRAME"}")
                resolve(true);
              else if (performance.now() > deadline) resolve(false);
              else requestAnimationFrame(inspect);
            }
            requestAnimationFrame(inspect);
          })`);
        assert.ok(ready, "clipboard target must be visible in the active document");
        await target.webContents.capturePage();
      }
      const input = target.webContents.debugger;
      input.attach();
      try {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await input.sendCommand("Input.dispatchMouseEvent", { type, x: 115, y, button: "left", clickCount: 1 });
        }
      } finally { input.detach(); }
      for (let i = 0; i < 100; i++) {
        await delay(20);
        const result = await frame.executeJavaScript("window.result");
        if (result) return result;
      }
      throw Error("No trusted click for " + mode + (target === win ? " in editor" : " in login window"));
    }
    async function denied(...args) {
      assert.equal(await click(...args), "NotAllowedError", args[0]);
      assert.equal(await clipboard.readText(), "sentinel");
    }
    async function run() {
      assert.equal(view.getURL(), "https://open-design.ai/studio/");
      assert.ok(view.session.storagePath.includes("studio-v2-guest"));
      const query = frame => frame.executeJavaScript(
        'navigator.permissions.query({ name: "clipboard-write" }).then(result => result.state)');
      assert.equal(await query(view.mainFrame), "granted");
      for (const [mode, text] of Object.entries({
        link: "https://example.test/share", prompt: "提示词🚀", "text/plain": "plain", copy: "copy",
      })) {
        assert.equal(await click(mode), "ok", mode);
        assert.equal(await clipboard.readText(), text);
      }
      assert.equal(await click("text/html"), "ok");
      const read = async type => (await clipboard.read())[0].getType(type);
      assert.ok((await (await read("text/html")).text()).includes("<b>fixture</b>"));
      assert.equal(await click("image/png"), "ok");
      const png = nativeImage.createFromBuffer(Buffer.from(await (await read("image/png")).arrayBuffer()));
      assert.deepEqual(png.getSize(), { width: 3, height: 2 });
      assert.equal(png.toBitmap()[3], 255);
      console.log("PASS system clipboard link, prompt, plain, HTML, PNG and selection copy");
      await denied("read");
      await denied("readText");
      await denied("camera");
      assert.equal(await click("notifications"), "denied");
      assert.equal(await click("geo"), 1);
      for (const i of [0, 1]) {
        const child = view.mainFrame.frames.find(frame => frame.url.endsWith("/frame" + i));
        assert.ok(child);
        assert.equal(await query(child), "denied");
        await denied("link", win, child, 125 + i * 100);
      }
      console.log("PASS denied reads, camera, notifications, location, same-origin and sandbox frames");
      const { signInWindow } = await import("../dist/login-window.js");
      const controller = new AbortController();
      const created = once(app, "browser-window-created");
      const stopped = assert.rejects(signInWindow(win, false, session.fromPartition("pending"),
        controller.signal, () => assert.fail("unexpected callback")));
      const [, login] = await created;
      await once(login.webContents, "did-finish-load");
      assert.equal(await query(login.webContents.mainFrame), "denied");
      await denied("link", login);
      controller.abort();
      await stopped;
      await view.loadURL("https://other.test/studio/");
      assert.equal(await query(view.mainFrame), "denied");
      await denied("link");
      const { recoveryPage } = await import("../dist/studio.js");
      await view.loadURL(recoveryPage(false));
      assert.equal(await view.executeJavaScript("typeof navigator.clipboard"), "undefined");
      console.log("PASS denied login window, other origin and offline recovery page");
    }
    view.once("did-finish-load", () => run().then(() => app.exit(0), error => {
      console.error(error);
      app.exit(1);
    }));
  });
  await import("../dist/electron.js");
}
