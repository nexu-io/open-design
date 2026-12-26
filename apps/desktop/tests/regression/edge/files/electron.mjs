import { app, BrowserWindow, dialog, session, utilityProcess } from "electron";
import { join, dirname } from "node:path";
import * as fs from "node:fs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { nativeOptions, downloadPath, options } from "../../../../dist/native-options.js";
import { attachDownloads } from "../../../../dist/downloads.js";
import { overwriteSmoke } from "../../../download-smoke.mjs";
import { loginSmoke } from "../../../login-smoke.mjs";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root && fs.realpathSync(root) === root && dirname(root) === process.env.OD_EDGE_PARENT);
const profile = join(root, "profile");
fs.mkdirSync(profile);
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.setPath("downloads", join(root, "downloads"));
const mode = process.argv.at(-1);
async function exercise() {
  if (mode === "login") {
    const other = session.fromPartition("persist:other");
    const url = "http://127.0.0.1/";
    await other.cookies.set({ url, name: "draft", value: "kept" });
    await loginSmoke(session.fromPartition("persist:fixture"));
    assert.equal((await other.cookies.get({ url, name: "draft" }))[0]?.value, "kept");
    return;
  }
  const folder = fs.mkdtempSync(join(root, "下载 é "));
  const win = new BrowserWindow({ show: false });
  const menu = nativeOptions(win, false, () => true, assert.fail).find(
    (item) => item.label === "Download location",
  ).submenu;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  await menu[0].click();
  assert.equal(options().directory, folder);
  assert.equal(downloadPath(win, "文件"), join(folder, "文件"));
  const server = createServer((_, res) => res.end("test download"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/test";
  if (mode === "save") await overwriteSmoke(folder, url);
  else {
    const target = join(folder, "同名.txt");
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    dialog.showMessageBox = async () => ({ response: 1 });
    dialog.showErrorBox = assert.fail;
    const fork = utilityProcess.fork;
    utilityProcess.fork = (...args) => {
      const child = fork(...args);
      const post = child.postMessage.bind(child);
      child.postMessage = (data) => post({ ...data, url });
      return child;
    };
    const views = [win, new BrowserWindow({ show: false })];
    const pending = views.map((view) => {
      const owner = view.webContents;
      owner.getURL = () => "https://open-design.ai/studio/";
      const downloads = attachDownloads(view, ["https://assets.open-design.ai"], {});
      owner.session.emit(
        "will-download",
        { preventDefault() {} },
        {
          getInitiatorOrigin: () => "https://open-design.ai",
          getURL: () => "https://assets.open-design.ai/file",
          getFilename: () => "同名.txt",
        },
        owner,
      );
      assert.ok(downloads.pending);
      return downloads.pending;
    });
    menu[1].click();
    await Promise.all(pending);
    assert.deepEqual(fs.readdirSync(folder).sort(), ["同名 (1).txt", "同名.txt"]);
    for (const name of fs.readdirSync(folder))
      assert.equal(fs.readFileSync(join(folder, name), "utf8"), "test download");
  }
  menu[1].click();
  assert.equal(options().directory, null);
  assert.equal(downloadPath(win, "文件"), join(root, "downloads", "文件"));
  server.close();
}
app
  .whenReady()
  .then(exercise)
  .then(
    () => {
      console.log("PASS EDGE_OK");
      app.exit(0);
    },
    (err) => {
      console.error("EDGE_ERROR", err.code ?? err.name, err.stack?.match(/electron.mjs:(\d+)/)?.[1]);
      app.exit(1);
    },
  );
