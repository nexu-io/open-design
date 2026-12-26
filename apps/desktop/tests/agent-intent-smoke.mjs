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
  const server = createServer({ cert, key: readFileSync(key) }, (req, res) => {
    if (req.url.endsWith("?fixture=404")) res.statusCode = 404;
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
    { stdio: ["ignore", "pipe", "inherit"], killSignal: "SIGKILL", env: { ...process.env, OD_SMOKE_ROOT: root }, timeout: 30000 },
  );
  let out = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { out += chunk; });
  const [code, signal] = await once(child, "close");
  process.stdout.write(out);
  server.close();
  assert.equal(signal, null);
  assert.equal(child.killed, false);
  assert.equal(code, 0);
  assert.equal(out.match(/^PASS .+/gm)?.length, 1);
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
        show: false,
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
      // Observe admission synchronously too, before executable discovery can finish.
      const { attachAgentIntent } = await import("../dist/agent-intent.js");
      let admissions = 0;
      attachAgentIntent(win, { ...runtime }, () => true, async () => { admissions++; });
      const messages = [];
      let prompt = Promise.withResolvers();
      dialog.showMessageBox = async (_, options) => {
        messages.push(options);
        prompt.resolve();
        return { response: 0 };
      };
      const studio = "https://open-design.ai/studio/";
      const { attachStudio } = await import("../dist/studio.js");
      const { attachProjectWindows } = await import("../dist/project-windows.js");
      const opened = Promise.withResolvers();
      attachProjectWindows(win, false, new Map(), () => true, () => {
        const sibling = new BrowserWindow({ show: false, webPreferences: { session: profile } });
        return { win: sibling, open: url => sibling.loadURL(url).then(() => opened.resolve(sibling), opened.reject) };
      });
      attachStudio(win, false, () => {});
      await win.loadURL(studio);
      const navigate = (path) => view.executeJavaScript(`history.pushState({}, "", ${JSON.stringify(path)})`);
      await navigate("/studio/settings/mcp");
      state.session = { phase: "Active", activeAccountId: "fixture" };
      await navigate("/studio/explore");
      async function addChild() {
        const child = once(view, "did-frame-finish-load");
        await view.executeJavaScript(`void document.body.appendChild(Object.assign(document.createElement("iframe"),
          { src: "/studio/mcp-setup/claude" }))`);
        await child;
        return view.mainFrame.frames[0];
      }
      const codex = studio + "mcp-setup/codex";
      const child = await addChild();
      await child.executeJavaScript('history.pushState({}, "", "/studio/settings/mcp")');
      // A subframe popup without a trusted main-frame click must not replace
      // the Studio document or open the agent dialog.
      win.show();
      win.focus();
      view.focus();
      await view.executeJavaScript(`{
        const field = document.createElement("textarea");
        const link = document.createElement("a");
        link.href = "/studio/mcp-setup/codex";
        link.textContent = "Open";
        link.style.cssText = "position:fixed;left:0;top:0;width:90px;height:48px;z-index:999";
        link.onclick = event => { event.preventDefault(); window.open(link.href); };
        document.body.append(field, link);
        field.focus();
      }`);
      await view.insertText("unsent draft");
      const draft = () => view.executeJavaScript("document.querySelector('textarea').value");
      assert.equal(await draft(), "unsent draft");
      const before = view.getURL();
      const windows = BrowserWindow.getAllWindows();
      let replacements = 0;
      const started = event => { if (event.isMainFrame) replacements++; };
      view.on("did-start-navigation", started);
      assert.equal(await child.executeJavaScript('window.open("/studio/mcp-setup/codex") === null', false), true);
      await view.executeJavaScriptInIsolatedWorld(999, [{ code: "true" }]);
      view.off("did-start-navigation", started);
      assert.equal(replacements, 0);
      assert.equal(view.getURL(), before);
      assert.deepEqual(BrowserWindow.getAllWindows(), windows);
      assert.equal(admissions, 0);
      assert.equal(messages.length, 0);
      assert.equal(await draft(), "unsent draft");
      assert.equal(await view.executeJavaScript('window.open("/studio/mcp-setup/codex") === null', false), true);
      await view.executeJavaScriptInIsolatedWorld(999, [{ code: "true" }]);
      assert.deepEqual(BrowserWindow.getAllWindows(), windows);
      assert.equal(view.getURL(), before);
      assert.equal(await draft(), "unsent draft");
      for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, x: 20, y: 20, button: "left", clickCount: 1 });
      const sibling = await opened.promise;
      assert.notEqual(sibling, win);
      assert.equal(sibling.webContents.getURL(), codex);
      assert.equal(BrowserWindow.getAllWindows().length, windows.length + 1);
      assert.equal(view.getURL(), before);
      assert.equal(await draft(), "unsent draft");
      assert.equal(admissions, 0);
      assert.equal(messages.length, 0);
      sibling.destroy();
      // Keep the unattributed loadURL landing as a separate negative control.
      for (const origin of ["unattributed", "subframe"]) {
        if (origin === "unattributed") await win.loadURL(codex);
        else {
          const frame = await addChild();
          await frame.executeJavaScript('history.pushState({}, "", "/studio/settings/mcp")');
          const loaded = once(view, "did-finish-load", { signal: AbortSignal.timeout(5000) });
          await frame.executeJavaScript('void setTimeout(() => { top.location.href = "/studio/mcp-setup/codex"; }, 0)');
          await loaded;
        }
        assert.equal(view.getURL(), codex);
        await navigate("/studio/mcp-setup?host=codex");
        await navigate("/studio/explore");
        assert.equal(admissions, 0);
        assert.equal(messages.length, 0);
      }
      const recovered = once(view, "did-finish-load");
      await view.executeJavaScript('void setTimeout(() => location.assign("/studio/settings/mcp?fixture=404"), 0)');
      await recovered;
      await win.loadURL(studio);
      assert.equal(messages.length, 0);
      assert.equal(admissions, 0);
      const sidebar = once(view, "did-navigate-in-page");
      await navigate("/studio/mcp/");
      const [, url, main] = await sidebar;
      assert.equal(url, studio + "mcp/");
      assert.equal(main, true);
      assert.equal(admissions, 1);
      await prompt.promise;
      await setImmediate();
      assert.equal(view.getURL(), studio + "mcp/");
      assert.equal(messages.length, 1);
      assert.equal(messages[0].defaultId, 0);
      assert.equal(messages[0].cancelId, 0);
      assert.equal(
        await view.executeJavaScript("typeof require + '/' + typeof window.opendesign"),
        "undefined/undefined",
      );
      await navigate("/studio/explore");
      await navigate("/studio/mcp-setup/codex?setup=manual");
      assert.equal(admissions, 2);
      await win.loadURL(studio + "settings/mcp");
      assert.equal(messages.length, 1);
      prompt = Promise.withResolvers();
      menu.items[0].click();
      await prompt.promise;
      assert.equal(messages.length, 2);
      assert.equal(messages[0].detail, messages[1].detail);
      await navigate("/studio/explore");
      const count = admissions;
      const full = once(view, "did-finish-load");
      await view.executeJavaScript('void setTimeout(() => location.assign("/studio/settings/mcp"), 0)');
      await full;
      assert.equal(admissions, count + 1);
      assert.equal(messages.length, 2);
      win.destroy();
      console.log("PASS offline Studio SPA, subframe, cancellation and native menu");
      app.exit(0);
    })
    .catch((error) => {
      console.error(error.name, error.stack?.match(/agent-intent-smoke.mjs:(\d+)/)?.[1]);
      app.exit(1);
    });
}
