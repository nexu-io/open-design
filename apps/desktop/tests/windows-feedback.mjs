import { app, BrowserWindow } from "electron";
import { once } from "node:events";
import { createServer } from "node:http";
import { statSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { attachDownloadFeedback } from "../dist/download-feedback.js";
import { attachDownloads } from "../dist/downloads.js";
import { appId } from "../dist/next-identity.js";

const root = app.getPath("userData");
app.setAppUserModelId(appId);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const values = [];
// Poll Explorer itself. Calling setProgressBar successfully does not guarantee
// the desktop's shell can see progress from that Windows account.
let idle;
async function sample(name, fraction) {
  const until = performance.now() + 12000;
  const calls = values.splice(0);
  let pixels;
  do {
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-STA", "-File",
      join(import.meta.dirname, "windows-feedback.ps1")], { windowsHide: true, timeout: 10000 });
    if (!stdout.trim()) {
      if (fraction === null) {
        console.log("PASS", name, "taskbar button removed");
        return;
      }
      continue;
    }
    if (fraction === null) continue;
    pixels = JSON.parse(stdout);
    const { fill, track } = pixels;
    const match = fraction === -1 ? track === 0 && fill > 0 && (idle ??= fill) === fill :
      fraction === 2 ? track === 0 && fill !== idle :
      track > 0 && Math.abs(fill / (fill + track) - fraction) < 0.1;
    if (match) {
      console.log("PASS", name, { fill, track, calls });
      return;
    }
  } while (performance.now() < until);
  assert.fail(JSON.stringify({ name, pixels, calls }));
}

setTimeout(() => app.exit(1), 90000).unref();
app.whenReady().then(async () => {
  app.setPath("downloads", root);
  const win = new BrowserWindow({ title: "OpenDesign Probe", width: 480, height: 360 });
  await win.loadURL("data:text/html,<title>OpenDesign Probe</title>");
  await sample("before", -1);
  win.setProgressBar(0.25);
  await sample("direct25", 0.25);
  win.setProgressBar(0.75);
  await sample("direct75", 0.75);
  win.setProgressBar(2, { mode: "indeterminate" });
  await sample("directUnknown", 2);
  win.setProgressBar(-1);
  await sample("cleared", -1);

  const set = win.setProgressBar.bind(win);
  win.setProgressBar = (n, options) => { values.push(n); set(n, options); };
  const view = win.webContents;
  // Substitute the local origin and the save dialog only.
  view.getURL = () => "https://open-design.ai/studio/";
  view.session.on("will-download", (_, item) => {
    item.getInitiatorOrigin = () => "https://open-design.ai";
    item.getURL = () => "https://open-design.ai/image.png";
  });
  const downloads = attachDownloads(win, [], {});
  async function download(kind) {
    const unknown = kind === "unknown";
    const chunk = Buffer.alloc(65536);
    const server = createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "image/png", ...(!unknown && { "Content-Length": 4 * chunk.length }) });
      res.write(chunk);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const target = join(root, kind + ".png");
    const done = Promise.withResolvers();
    view.session.once("will-download", (_, item) => {
      item.setSavePath(target);
      item.once("done", (_, state) => done.resolve(state));
    });
    const response = once(server, "request");
    view.downloadURL("http://127.0.0.1:" + server.address().port + "/image.png");
    const [, res] = await response;
    while (!values.some(n => unknown ? n === 2 : n === 0.25)) {
      await delay(50);
    }
    await sample(kind + "25", unknown ? 2 : 0.25);
    if (kind === "close") {
      app.on("window-all-closed", () => {});
      win.destroy();
      assert.equal(downloads.directCount, 0);
      res.destroy();
      server.close();
      await sample("closed", null);
      return;
    }
    res.write(Buffer.concat([chunk, chunk]));
    if (!unknown) while (!values.includes(0.75)) await delay(50);
    await sample(kind + "75", unknown ? 2 : 0.75);
    res.end(chunk);
    assert.equal(await done.promise, "completed");
    assert.equal(statSync(target).size, 4 * chunk.length);
    assert.equal(downloads.directCount, 0);
    assert.equal(values.at(-1), -1);
    await sample(kind + "End", -1);
    server.close();
  }
  await download("known");
  await download("unknown");
  // Drive terminal states independently of Chromium's automatic retry policy.
  const feedback = attachDownloadFeedback(win);
  const first = feedback.start(feedback.generation);
  first.progress(25, 100);
  const second = feedback.start(feedback.generation);
  second.progress(75, 100);
  await sample("parallel", 0.5);
  second.finish({ state: "cancelled" });
  await sample("remaining", 0.25);
  first.finish({ state: "failed" });
  await sample("failed", -1);
  const retired = feedback.start(feedback.generation);
  retired.progress(75, 100);
  await sample("switch", 0.75);
  feedback.reset();
  retired.progress(1, 2);
  await sample("retired", -1);
  await download("close");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
