import { dialog, utilityProcess } from "electron";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { attachDownloads } from "../dist/downloads.js";

export async function overwriteSmoke(root, localUrl) {
  const target = join(root, "existing.txt");
  writeFileSync(target, "old");
  const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
  const original = { showSaveDialog: dialog.showSaveDialog, showErrorBox: dialog.showErrorBox };
  const fork = utilityProcess.fork;
  const finished = Promise.withResolvers();
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    dialog.showErrorBox = () => finished.reject(new Error("overwrite failed"));
    utilityProcess.fork = (...args) => {
      const child = fork(...args);
      const post = child.postMessage.bind(child);
      child.postMessage = data => post({ ...data, url: localUrl });
      once(child, "exit").then(() => setImmediate(() => finished.resolve()));
      return child;
    };
    const downloads = attachDownloads({ webContents: view, isDestroyed: () => false }, ["https://assets.open-design.ai"]);
    view.session.emit("will-download", { preventDefault() {} }, {
      getURL: () => "https://assets.open-design.ai/file", getFilename: () => "existing.txt",
    }, view);
    await finished.promise;
    await downloads.pending;
    assert.equal(readFileSync(target, "utf8"), "test download");
    assert.ok(!readdirSync(root).some(name => name.startsWith(".od-download-")));
    console.log("PASS overwrite existing download and remove staging directory");
  } finally {
    Object.assign(dialog, original);
    utilityProcess.fork = fork;
  }
}
