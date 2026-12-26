// Node-only host for the shell. Keep real storage, routing and publication code.
import { registerHooks } from "node:module";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { writeFileSync } from "node:fs";

const host =
  "data:text/javascript," +
  encodeURIComponent(`
  export const app={getLocale:()=> 'en'},net={},BrowserWindow={},shell={},Menu={},powerMonitor={};
  export const session={fromPartition:()=>({webRequest:{onHeadersReceived(){}}})};
  export const utilityProcess={},dialog={},Notification={},powerSaveBlocker={};
`);
const { app, dialog, utilityProcess } = await import(host);
const target = new URL("../../../../dist/downloads.js", import.meta.url).href;
const hooks = registerHooks({
  resolve(name, ctx, next) {
    return name === "electron" ? { url: host, shortCircuit: true } : next(name, ctx);
  },
  load(url, ctx, next) {
    const result = next(url, ctx);
    if (url !== target) return result;
    return { ...result, source: String(result.source) + "\nexport {suggestion};" };
  },
});
const { attachDownloads, suggestion } = await import(target);
export const { startDesktop } = await import("../../../../dist/startup-storage.js");
hooks.deregister();
export { suggestion as suggest, app, dialog };

export async function download({ root, inside }, target, bytes, beforeCleanup) {
  app.getPath = (key) => join(root, key === "userData" ? "profile" : "downloads");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: inside(target) });
  dialog.showMessageBox = async () => ({ response: 1 });
  let failed = false,
    part,
    hookError;
  dialog.showErrorBox = () => {
    failed = true;
  };
  utilityProcess.fork = () => {
    const child = new EventEmitter();
    child.postMessage = ({ path, url }) => {
      const request = new URL(url).pathname.slice(1);
      writeFileSync(inside(path), request, { flag: "wx" });
      child.emit("message", { result: "completed" });
      part = path;
      child.emit("exit", 0);
    };
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  const owner = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
  const win = Object.assign(new EventEmitter(), {
    webContents: owner,
    isDestroyed: () => false,
    isFocused: () => true,
    setProgressBar(value) {
      if (value === -1 && part && beforeCleanup) {
        try {
          beforeCleanup(part);
        } catch (e) {
          hookError = e;
        }
        part = undefined;
      }
    },
  });
  const active = attachDownloads(win, ["https://assets.open-design.ai"]);
  owner.session.emit(
    "will-download",
    { preventDefault() {} },
    {
      getInitiatorOrigin: () => "https://open-design.ai",
      getURL: () => "https://assets.open-design.ai/" + bytes,
      getFilename: () => "file.txt",
    },
    owner,
  );
  if (!active.pending) throw Error("download not admitted");
  await active.pending;
  win.emit("closed");
  if (hookError) throw hookError;
  return !failed;
}
