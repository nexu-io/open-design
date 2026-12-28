import { app, dialog, net } from "electron";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { createServer } from "node:http";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  desktopOptions, handOffUpdate, readUpdateAttempt, saveRecovery, signUpdateFeedV2, startupUpdateStatus, updateRoot,
} from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { watchStudioRecovery } from "../dist/updater.js";
import { studio } from "../dist/project-route.js";
import { beforeStudio, startupMinimum } from "../dist/startup-update.js";
import { configureDesktopPaths } from "../dist/startup.js";

assert.ok(process.env.OD_SMOKE_ROOT);
assert.equal(app.getPath("userData"), process.env.OD_SMOKE_ROOT);
const root = configureDesktopPaths(app);
const mode = process.argv.at(-1);
const pair = generateKeyPairSync("ed25519");
const source = { channel: "test", url: updateRoot("test"), publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }) };
const version = "1.0.0-beta.1000", bytes = Buffer.from("fixture");
const mac = mode.includes("-mac-") || process.arch === "arm64";
const target = { platform: mac ? "darwin" : "win32", arch: process.arch, version: "1.0.0-beta.999" };
const item = { version, arch: target.arch, size: bytes.length,
  filename: "OpenDesign-" + version + "-" + target.platform + "-" + target.arch + (mac ? ".zip" : ".exe"),
  sha256: createHash("sha256").update(bytes).digest("hex") };
const empty = { paused: false, targets: [], percentage: 0, minVersion: null, revoked: [] };
const draft = { draftId: "test", revision: 1, payloadJson: "{}", updatedAtMs: 1 };

app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const outcomes = [];
  runtime.reports = { update(fact) { outcomes.push(fact); }, pause() {}, record() {}, async finish() {} };
  const opening = new AbortController();
  const status = () => startupUpdateStatus(root, "test", target);
  const resume = mode.endsWith("-resume");
  const repeat = mode === "--floor-win" && status() === "probe";
  if (resume || repeat) assert.deepEqual(runtime.shellStore.getDraft("test"), draft);
  else runtime.shellStore.saveDraft(draft);
  desktopOptions(root).save({ language: mode === "--floor-quit" ? "zh" : "en" });
  let downloads = 0, manifests = 0, installed = false;
  const server = createServer((req, res) => {
    if (req.url.endsWith("feed-v2.json")) {
      const paused = ++manifests === 3 && mode === "--floor-revoke";
      const clear = manifests === 3 && mode === "--floor-clear";
      const sequence = manifests + (repeat ? 3 : 0);
      const os = paused ? { ...empty, paused: true, revoked: [version] } :
        { ...empty, percentage: 100, minVersion: clear ? null : version, targets: [item] };
      res.end(signUpdateFeedV2({
        channel: "test", schema: 2, sequence, product: "opendesign-next-test",
        notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 3600000, darwin: mac ? os : empty, win32: mac ? empty : os,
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
  if (resume) {
    assert.equal(status(), "recover");
    const success = mode === "--floor-install-resume";
    if (!success) assert.equal(readUpdateAttempt(root), undefined, "failure notice already acknowledged");
    assert.equal(await beforeStudio(runtime, opening.signal, success ? { ...target, version } : target), false);
    assert.equal(manifests, 0);
    if (success) assert.equal(status(), "skip");
    else {
      assert.equal(status(), "recover");
      // Supply editor navigation events without loading any account or external site.
      let url;
      const view = Object.assign(new EventEmitter(), { getURL: () => url });
      watchStudioRecovery(view, root, "test");
      for (const [location, code] of [["data:text/html,offline", 200], [studio + "auth/login", 200], [studio, 503]]) {
        url = location;
        view.emit("did-navigate", {}, url, code);
        view.emit("did-finish-load");
        assert.equal(status(), "recover");
      }
      url = studio;
      view.emit("did-navigate", {}, url, 200);
      assert.equal(status(), "recover");
      view.emit("did-finish-load");
      assert.equal(status(), "probe", "only a loaded Studio document spends the bypass");
      assert.equal(await beforeStudio(runtime, opening.signal, target), false, "the cached hint alone cannot block");
      assert.equal(manifests, 1, "probe again after the one recovery launch");
    }
    server.close();
    runtime.shutdown();
    console.log("PASS", mode, success ? "new version clears recovery" : "Studio allowed after failed handoff");
    return app.exit(0);
  }
  if (!repeat) {
    assert.equal(await beforeStudio(runtime, opening.signal, target), false);
    assert.equal(manifests, 0, "no initial probe without a verified minimum");
  }
  const filePath = join(root, repeat ? "second.zip" : "diagnostics.zip");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  const messages = [], failures = [];
  dialog.showMessageBox = async (_, options) => { messages.push(options.message); return { response: 0 }; };
  dialog.showErrorBox = (_, message) => failures.push(message);
  dialog.showMessageBoxSync = () => 1;
  const created = once(app, "browser-window-created");
  const handoff = ["--floor-win", "--floor-mac-before", "--floor-mac-swap"].includes(mode);
  if (handoff) app.once("quit", () => {
    assert.equal(failures.length, 1);
    assert.deepEqual(outcomes, ["download-success", "upgrade-failure"]);
    assert.equal(status(), "recover");
    assert.equal(readUpdateAttempt(root), undefined);
    console.log("PASS", mode, "installer failed after shutdown, notice acknowledged");
  });
  const result = startupMinimum(runtime, opening.signal, target, source, async staged => {
    if (mode === "--floor-prepare") throw Error("fixture");
    return {
      async install() {
        assert.equal(runtime.getState().quit.phase, "Terminated");
        assert.equal(status(), "recover");
        await handOffUpdate(root, target.version, version, mode.includes("-mac-") ? "darwin" : "win32", async () => {
          if (mode === "--floor-mac-swap") {
            await saveRecovery(root, { previous: target.version, next: version, folder: ".od-rollback-abcdef",
              previousInode: "1", nextInode: "2" });
            assert.ok(readUpdateAttempt(root));
          }
          if (handoff) throw Error("installer unavailable");
          installed = true;
          await staged.dispose();
        });
      },
      async recheck() {
        if (mode === "--floor-storage") mkdirSync(join(root, ".update-startup-test.json.od-lock.sqlite-journal"));
      },
      discard: staged.dispose,
    };
  }, async () => {});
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
  if (handoff) return;
  if (mode === "--floor-fail") assert.match(messages.at(-1), /reach the update server/);
  if (mode === "--floor-prepare") assert.match(messages.at(-1), /prepare the update/);
  if (mode === "--floor-storage") assert.match(messages.at(-1), /save update history/);
  if (mode === "--floor-clear" || mode === "--floor-revoke") {
    assert.equal(status(), "skip");
    assert.equal(await beforeStudio(runtime, opening.signal, target), false);
    assert.equal(manifests, 3);
  }
  const success = mode === "--floor-install";
  assert.equal(ended, success || mode === "--floor-quit");
  assert.equal(installed, success);
  if (success) assert.deepEqual(outcomes, ["download-success", "handoff"]);
  assert.equal(downloads, mode === "--floor-fail" ? 2 : ["--floor-open", "--floor-quit"].includes(mode) ? 0 : 1);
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
