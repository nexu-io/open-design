import { app, BrowserWindow } from "electron";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { attachDownloads } from "../dist/downloads.js";
import { appId } from "../dist/next-identity.js";

const root = app.getPath("userData");
app.setAppUserModelId(appId);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const values = [];
const trace = n => writeFileSync(join(root, "stage"), String(n));
async function sample(name) {
  writeFileSync(join(root, name), JSON.stringify(values.splice(0)));
  while (!existsSync(join(root, name + ".done"))) await delay(50);
}
app.whenReady().then(async () => {
  app.setPath("downloads", root);
  const win = new BrowserWindow({ title: "OpenDesign Probe", width: 480, height: 360 });
  await win.loadURL("data:text/html,<title>OpenDesign Probe</title>");
  await sample("before");
  win.setProgressBar(0.25);
  await sample("direct25");
  win.setProgressBar(0.75);
  await sample("direct75");
  win.setProgressBar(2, { mode: "indeterminate" });
  await sample("directUnknown");
  win.setProgressBar(-1);
  await sample("cleared");

  const set = win.setProgressBar.bind(win);
  win.setProgressBar = (n, options) => { values.push(n); set(n, options); };
  const view = win.webContents;
  // Substitute the local origin and the save dialog only.
  view.getURL = () => "https://open-design.ai/studio/";
  view.session.on("will-download", (_, item) => {
    item.getInitiatorOrigin = () => "https://open-design.ai";
    item.getURL = () => "https://open-design.ai/image.png";
  });
  trace(1);
  const downloads = attachDownloads(win, [], {});
  for (const kind of ["known", "unknown"]) {
    trace(2);
    const chunk = Buffer.alloc(65536);
    const server = createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "image/png", ...(kind === "known" && { "Content-Length": 4 * chunk.length }) });
      res.write(chunk);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const target = join(root, kind + ".png");
    const done = Promise.withResolvers();
    view.session.once("will-download", (_, item) => {
      trace(5);
      item.setSavePath(target);
      trace(6);
      item.once("done", (_, state) => done.resolve(state));
    });
    const response = once(server, "request");
    trace(3);
    view.downloadURL("http://127.0.0.1:" + server.address().port + "/image.png");
    const [, res] = await response;
    trace(4);
    while (!values.some(n => kind === "known" ? n === 0.25 : n === 2)) {
      if (values.length) trace(7);
      await delay(50);
    }
    await sample(kind + "25");
    res.write(Buffer.concat([chunk, chunk]));
    if (kind === "known") while (!values.includes(0.75)) await delay(50);
    await sample(kind + "75");
    res.end(chunk);
    assert.equal(await done.promise, "completed");
    assert.equal(statSync(target).size, 4 * chunk.length);
    assert.equal(downloads.directCount, 0);
    assert.equal(values.at(-1), -1);
    await sample(kind + "End");
    server.close();
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
