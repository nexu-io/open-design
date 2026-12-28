import { app, BrowserWindow, dialog, net } from "electron";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { signUpdateFeedV2, updateRoot } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { startupMinimum } from "../dist/startup-update.js";
import { configureDesktopPaths } from "../dist/startup.js";

assert.ok(process.env.OD_SMOKE_ROOT);
assert.equal(app.getPath("userData"), process.env.OD_SMOKE_ROOT);
const root = configureDesktopPaths(app);
const mode = process.argv.at(-1);
const pair = generateKeyPairSync("ed25519");
const source = { channel: "test", url: updateRoot("test"), publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }) };
const version = "1.0.0-beta.6", bytes = Buffer.from("fixture");
const target = { platform: "win32", arch: "x64", version: "1.0.0-beta.5" };
const item = { version, arch: "x64", size: bytes.length, filename: "OpenDesign-" + version + "-win32-x64.exe",
  sha256: createHash("sha256").update(bytes).digest("hex") };
const empty = { paused: false, targets: [], percentage: 0, minVersion: null, revoked: [] };
const draft = { draftId: "test", revision: 1, payloadJson: "{}", updatedAtMs: 1 };

app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  runtime.shellStore.saveDraft(draft);
  let downloads = 0, manifests = 0, installed = false;
  const server = createServer((req, res) => {
    if (req.url.endsWith("feed-v2.json")) {
      const paused = ++manifests === 3 && mode === "--floor-revoke";
      const clear = manifests === 3 && mode === "--floor-clear";
      res.end(signUpdateFeedV2({
        channel: "test", schema: 2, sequence: manifests, product: "opendesign-next-test",
        notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 3600000, darwin: empty,
        win32: paused ? { ...empty, paused: true, revoked: [version] } :
          { ...empty, percentage: 100, minVersion: clear ? null : version, targets: [item] },
      }, pair.privateKey.export({ type: "pkcs8", format: "pem" })));
    } else {
      downloads++;
      if (mode === "--floor-fail") res.writeHead(503).end();
      else res.end(bytes);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const request = net.request.bind(net);
  net.request = options => {
    assert.ok(options.url.startsWith(source.url));
    return request({ ...options, url: "http://127.0.0.1:" + server.address().port + "/" + options.url.slice(source.url.length) });
  };
  const opening = new AbortController();
  const filePath = join(root, "diagnostics.zip");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  dialog.showMessageBox = async () => ({ response: 0 });
  dialog.showMessageBoxSync = () => 1;
  const created = once(app, "browser-window-created");
  const result = startupMinimum(runtime, opening.signal, target, source, async staged => ({
    async install() {
      assert.equal(runtime.getState().quit.phase, "Terminated");
      installed = true;
      await staged.dispose();
    },
    async recheck() {},
    discard: staged.dispose,
  }), async () => {});
  const [, win] = await created;
  await once(win, "show");
  assert.ok(win.webContents.getURL().startsWith("data:text/html"));
  const click = button => win.webContents.executeJavaScript(`document.querySelector('a[href="od-update://${button}/"]').click()`, true);
  assert.equal(await win.webContents.executeJavaScript("document.links.length"), 3);
  await click("export");
  for (let n = 0; n < 100 && !existsSync(filePath); n++) await delay(20);
  assert.ok(existsSync(filePath));
  assert.deepEqual(runtime.shellStore.getDraft("test"), draft);
  if (mode === "--floor-open") opening.abort();
  else await click(mode === "--floor-quit" ? "quit" : "install");
  const ended = await result;
  const success = mode === "--floor-install";
  assert.equal(ended, success || mode === "--floor-quit");
  assert.equal(installed, success);
  assert.equal(downloads, mode === "--floor-fail" ? 2 : success || mode === "--floor-revoke" || mode === "--floor-clear" ? 1 : 0);
  assert.ok(win.isDestroyed());
  if (!ended) {
    await delay(50);
    assert.deepEqual(runtime.shellStore.getDraft("test"), draft);
    assert.equal(runtime.getState().quit.phase, "Idle");
    runtime.shutdown();
  }
  server.close();
  console.log("PASS", mode, "export, downloads", downloads, "installed", installed, "ended", ended);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
