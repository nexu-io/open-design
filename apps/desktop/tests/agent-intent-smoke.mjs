// Run with ELECTRON_BIN under Xvfb. Chromium resolves the Studio host to the offline HTTPS fixture.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";

if (!process.versions.electron) {
  const root = mkdtempSync(join(tmpdir(), "agent-intent-"));
  const key = join(root, "fixture.key");
  const cert = execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-days",
      "1",
      "-keyout",
      key,
      "-subj",
      "/CN=open-design.ai",
      "-addext",
      "subjectAltName=DNS:open-design.ai,DNS:other.test",
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const pin = createHash("sha256")
    .update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
  const server = createServer({ cert, key: readFileSync(key) }, (_, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end("<title>Offline Studio</title><body>Studio</body>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const dest = "127.0.0.1:" + server.address().port;
  const child = spawn(
    process.env.ELECTRON_BIN ?? "electron",
    [
      "--no-proxy-server",
      "--host-resolver-rules=MAP open-design.ai:443 " + dest + ", MAP * ~NOTFOUND",
      "--ignore-certificate-errors-spki-list=" + pin,
      fileURLToPath(import.meta.url),
    ],
    { stdio: "inherit", env: { ...process.env, OD_SMOKE_ROOT: root }, timeout: 30000 },
  );
  const [code] = await once(child, "exit");
  server.close();
  assert.equal(code, 0);
} else {
  const { app, BrowserWindow, dialog, Menu, session } = await import("electron");
  const { attachLocalAgents } = await import("../dist/agent-connect.js");
  assert.ok(process.env.OD_SMOKE_ROOT);
  app.setPath("userData", process.env.OD_SMOKE_ROOT);
  app
    .whenReady()
    .then(async () => {
      const profile = session.fromPartition("agent-intent-fixture");

      const win = new BrowserWindow({
        show: true,
        webPreferences: {
          session: profile,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      const state = { boot: {}, quit: { phase: "Idle" }, session: { phase: "SignedOut", activeAccountId: null } };
      const runtime = { dataRootDir: process.env.OD_SMOKE_ROOT, getState: () => state };
      const menu = Menu.buildFromTemplate(attachLocalAgents(win, false, runtime, () => true));
      const view = win.webContents;
      const messages = [];
      let prompt = Promise.withResolvers();
      dialog.showMessageBox = async (_, options) => {
        messages.push(options);
        prompt.resolve();
        return { response: 0 };
      };
      const studio = "https://open-design.ai/studio/";
      await win.loadURL(studio);
      const navigate = (path) => view.executeJavaScript(`history.pushState({}, "", ${JSON.stringify(path)})`);
      await navigate("/studio/settings/mcp");
      state.session = { phase: "Active", activeAccountId: "fixture" };
      await navigate("/studio/explore");
      const child = once(view, "did-frame-finish-load");
      await view.executeJavaScript(`void document.body.appendChild(Object.assign(document.createElement("iframe"),
    { src: "/studio/mcp-setup/claude" }))`);
      await child;

      assert.equal(messages.length, 0);
      await view.executeJavaScript('history.pushState({}, "", "/studio/mcp-setup/codex?setup=manual")');
      await prompt.promise;
      await setImmediate();
      assert.equal(view.getURL(), studio + "mcp-setup/codex?setup=manual");
      assert.equal(messages.length, 1);
      assert.equal(messages[0].defaultId, 0);
      assert.equal(messages[0].cancelId, 0);
      assert.equal(
        await view.executeJavaScript("typeof require + '/' + typeof window.opendesign"),
        "undefined/undefined",
      );
      await navigate("/studio/explore");
      await win.loadURL(studio + "settings/mcp");
      assert.equal(messages.length, 1);
      prompt = Promise.withResolvers();
      menu.items[0].click();
      await prompt.promise;
      assert.equal(messages.length, 2);
      assert.equal(messages[0].detail, messages[1].detail);
      win.destroy();
      console.log("PASS offline Studio SPA, subframe, cancellation and native menu");
      app.exit(0);
    })
    .catch((error) => {
      console.error(error.name);
      app.exit(1);
    });
}
