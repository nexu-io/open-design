import { dialog, utilityProcess } from "electron";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync, readdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { attachDownloads } from "../dist/downloads.js";

export async function overwriteSmoke(root, localUrl) {
  const folder = mkdtempSync(join(root, "publish-"));
  const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
  const original = {
    showSaveDialog: dialog.showSaveDialog, showErrorBox: dialog.showErrorBox, showMessageBox: dialog.showMessageBox,
  };
  const fork = utilityProcess.fork;
  try {
    const bars = [];
    const win = Object.assign(new EventEmitter(), {
      webContents: view, isDestroyed: () => false, isFocused: () => true,
      setProgressBar(value) { bars.push(value); },
    });
    const downloads = attachDownloads(win, ["https://assets.open-design.ai"], {});
    for (const mode of ["new", "just-created", "existing", "changed", "during"]) {
      bars.length = 0;
      const target = join(folder, mode + ".txt");
      const firstCopy = join(folder, mode + " (1).txt");
      const notices = [];
      if (mode === "existing" || mode === "changed") writeFileSync(target, "old");
      let prompts = 0, errors = 0, starts = 0;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
      dialog.showMessageBox = async (_, options) => {
        if (options.buttons.length === 1) {
          notices.push(options.detail);
          return { response: 0 };
        }
        assert.ok(options.detail.includes(target));
        assert.equal(options.defaultId, 0);
        prompts++;
        return { response: mode === "just-created" ? options.cancelId : 1 };
      };
      dialog.showErrorBox = () => { errors++; };
      utilityProcess.fork = (...args) => {
        starts++;
        if (mode === "existing") writeFileSync(firstCopy, "other copy");
        if (mode === "changed" || mode === "during") writeFileSync(target, "concurrent");
        const child = fork(...args);
        const post = child.postMessage.bind(child);
        child.postMessage = data => post({ ...data, url: localUrl });
        return child;
      };
      view.session.emit("will-download", { preventDefault() {} }, {
        getInitiatorOrigin: () => "https://open-design.ai", getURL: () => "https://assets.open-design.ai/file", getFilename: () => mode,
      }, view);
      if (mode === "just-created") writeFileSync(target, "concurrent");
      await downloads.pending;
      assert.equal(bars.at(-1), starts ? -1 : undefined);
      if (starts) assert.ok(bars.includes(1), "worker reported all bytes");
      assert.equal(starts, mode === "just-created" ? 0 : 1, mode);
      assert.equal(prompts, ["new", "during"].includes(mode) ? 0 : 1, mode);
      assert.equal(errors, 0, mode);
      assert.equal(readFileSync(target, "utf8"), mode === "new" ? "test download" : mode === "existing" ? "old" : "concurrent");
      if (mode === "existing") assert.equal(readFileSync(firstCopy, "utf8"), "other copy");
      if (["existing", "changed", "during"].includes(mode)) {
        const copy = mode === "existing" ? join(folder, mode + " (2).txt") : firstCopy;
        assert.deepEqual(notices, [copy]);
        assert.equal(readFileSync(copy, "utf8"), "test download");
      } else assert.deepEqual(notices, []);
      assert.ok(!readdirSync(folder).some(name => name.startsWith(".od-download-")));
      console.log("PASS download", mode);
    }
  } finally {
    Object.assign(dialog, original);
    utilityProcess.fork = fork;
  }
}
