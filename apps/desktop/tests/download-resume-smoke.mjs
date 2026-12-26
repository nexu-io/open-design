// Run with Electron after building the shell. Only the approved URL is redirected to loopback.
import { app, dialog, session, utilityProcess } from "electron";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopOptions } from "@open-design/desktop-adapters";
import { attachDownloads } from "../dist/downloads.js";

const root = mkdtempSync(join(tmpdir(), "resume-"));
// Windows keeps the Chromium profile locked until Electron exits. The runner
// owns --user-data-dir and can remove it after the process closes.
const profileRoot = app.commandLine.hasSwitch("user-data-dir") ? app.getPath("userData") : root;
app.setPath("userData", join(profileRoot, "profile"));
app.getLocale = () => "zh-CN";
desktopOptions(profileRoot).save({ language: "en" });
const original = Buffer.from(Array.from({ length: 524288 }, (_, i) => (i * 17 + (i >> 9)) % 251));
const replacement = Buffer.from(original.map(byte => byte ^ 0xaa));
async function exercise(mode, native) {
  const destination = join(root, (native ? "native-" : "worker-") + mode);
  const requests = [], prompts = [], errors = [];
  const server = createServer((req, res) => {
    requests.push([req.headers.range, req.headers["if-range"]]);
    // Exhaust Chromium's automatic retries to exercise the real DownloadItem.resume().
    const interrupt = native ? !prompts.length && requests.length <= 8 : requests.length === 1;
    const bytes = mode === "changed" && !interrupt ? replacement : original;
    const offset = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1] ?? 0);
    const partial = offset > 0 && (interrupt || mode !== "ignored");
    const start = partial ? offset : 0;
    res.writeHead(partial ? 206 : 200, {
      "Content-Type": "application/octet-stream", "Content-Length": bytes.length - start,
      "Accept-Ranges": "bytes", ETag: bytes === original ? '"v1"' : '"v2"',
      ...(partial ? { "Content-Range": `bytes ${start}-${bytes.length - 1}/${bytes.length}` } : {}),
    });
    if (interrupt) {
      res.write(bytes.subarray(start, start + (native ? 32768 : 131072)), () => setTimeout(() => res.destroy(), 80));
    } else res.end(bytes.subarray(start));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const fork = utilityProcess.fork;
  try {
    const url = "http://127.0.0.1:" + server.address().port + "/";
    if (native) {
      const profile = session.fromPartition("native-" + mode, { cache: false });
      const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
      const win = Object.assign(new EventEmitter(), {
        webContents: view, isDestroyed: () => false, isFocused: () => true, setProgressBar() {},
      });
      const downloads = attachDownloads(win, [], {});
      dialog.showErrorBox = (_, message) => errors.push(message);
      dialog.showMessageBox = async (_, options) => { prompts.push(options); return { response: options.defaultId }; };
      const finished = Promise.withResolvers();
      profile.once("will-download", (_, item) => {
        item.setSavePath(destination);
        item.once("done", (_, state) => finished.resolve(state));
        // Adapt only the local test origin. Chromium owns the file, events,
        // validation metadata, automatic retry, resume and cancellation.
        const local = new Proxy(item, { get(target, key) {
          if (key === "getURL") return () => "https://open-design.ai/export";
          if (key === "getInitiatorOrigin") return () => "https://open-design.ai";
          const value = target[key];
          return typeof value === "function" ? value.bind(target) : value;
        } });
        view.session.emit("will-download", { preventDefault: assert.fail }, local, view);
      });
      profile.downloadURL(url);
      const state = await finished.promise;
      assert.equal(downloads.directCount, 0);
      assert.equal(prompts.length, 1);
      assert.match(requests[1][0], /^bytes=[1-9]\d*-$/);
      if (mode === "changed") {
        assert.equal(state, "cancelled");
        assert.equal(errors.length, 1);
        assert.equal(errors[0], "Download cannot resume. Export again.");
        // Chromium may delete the file between existsSync and watcher registration.
        const deadline = performance.now() + 2000;
        while (existsSync(destination) && performance.now() < deadline) await delay(10);
        assert.equal(existsSync(destination), false);
        console.log("PASS native changed", JSON.stringify(requests), "cancelled, no file");
        return;
      }
      assert.equal(state, "completed");
      assert.deepEqual(errors, []);
    } else {
      utilityProcess.fork = (...args) => {
        const child = fork(...args);
        const post = child.postMessage.bind(child);
        child.postMessage = data => post({ ...data, url });
        return child;
      };
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
      dialog.showErrorBox = (_, message) => errors.push(message);
      dialog.showMessageBox = async (_, options) => {
        prompts.push(options);
        return { response: prompts.length <= 2 ? options.defaultId : options.cancelId };
      };
      const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
      const win = Object.assign(new EventEmitter(), {
        webContents: view, isDestroyed: () => false, isFocused: () => true, setProgressBar() {},
      });
      const downloads = attachDownloads(win, ["https://assets.open-design.ai"], {});
      view.session.emit("will-download", { preventDefault() {} }, {
        getInitiatorOrigin: () => "https://open-design.ai", getURL: () => "https://assets.open-design.ai/file",
        getFilename: () => mode,
      }, view);
      await downloads.pending;
      assert.deepEqual(errors, [], mode);
      assert.equal(prompts[0]?.defaultId, 0);
      assert.equal(prompts[0].cancelId, 1);
      assert.match(requests[1][0], /^bytes=[1-9]\d*-$/);
      assert.equal(requests[1][1], '"v1"');
      assert.equal(prompts.length, mode === "partial" ? 1 : 2);
      if (mode !== "partial") {
        assert.match(prompts[1].buttons[0], /Download again|重新下载/);
        assert.deepEqual(requests[2], [undefined, undefined]);
      }
    }
    const result = readFileSync(destination);
    assert.ok(result.equals(mode === "changed" ? replacement : original), mode);
    assert.ok(!readdirSync(root).some(name => name.startsWith(".od-download-")));
    console.log("PASS", native ? "native" : "worker", mode, JSON.stringify(requests), result.length, createHash("sha256").update(result).digest("hex"));
  } finally {
    utilityProcess.fork = fork;
    server.closeAllConnections();
    server.close();
  }
}

app.whenReady().then(async () => {
  const faults = [];
  app.on("child-process-gone", (_, details) => {
    if (details.type === "Utility" && details.reason !== "clean-exit") faults.push(details.reason);
  });
  let failed = false;
  for (const native of [false, true]) for (const mode of ["partial", "ignored", "changed"]) {
    try { await exercise(mode, native); } catch (error) { failed = true; console.error(error); }
  }
  // Chromium holds the profile open on Windows. The regression runner owns its
  // isolated TEMP and removes it once Electron exits.
  if (process.platform !== "win32" || !process.env.OD_FIXTURE)
    rmSync(root, { recursive: true, force: true });
  if (faults.length) { console.error("Unexpected utility exits", faults); failed = true; }
  app.exit(Number(failed));
});
