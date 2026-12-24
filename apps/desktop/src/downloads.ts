import { displayName } from "./next-identity.js";
import { app, dialog, session, utilityProcess, type BrowserWindow, type UtilityProcess } from "electron";
import { link, lstat, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { fireAndLog } from "@open-design/desktop-adapters";
import { attachDownloadFeedback } from "./download-feedback.js";
import { isStudioSite } from "./studio.js";

export interface Downloads {
  children: Set<UtilityProcess>;
  pending: Promise<void> | undefined;
  closing: boolean;
  disposeFeedback(): void;
}

function suggestion(raw: string): string {
  const name = raw.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return "download";
  if (Buffer.byteLength(name) <= 240) return name;
  const suffix = /\.[a-z0-9]{1,12}$/i.exec(name)?.[0] ?? "";
  return Array.from(name).slice(0, 56).join("") + suffix;
}

export function attachDownloads(win: BrowserWindow, origins: readonly string[]): Downloads {
  const children = new Set<UtilityProcess>();
  const isolated = session.fromPartition("transfer", { cache: false });
  isolated.webRequest.onHeadersReceived((details, done) => {
    const headers = Object.entries(details.responseHeaders ?? {}).filter(([key]) => key.toLowerCase() !== "set-cookie");
    done({ responseHeaders: Object.fromEntries(headers) });
  });
  const feedback = attachDownloadFeedback(win);
  const downloads: Downloads = { children, pending: undefined, closing: false, disposeFeedback: feedback.dispose };
  const profile = win.webContents.session;
  profile.on("will-download", onDownload);
  win.once("closed", () => profile.off("will-download", onDownload));
  function onDownload(event: Electron.Event, item: Electron.DownloadItem, source: Electron.WebContents): void {
    const url = item.getURL();
    const target = URL.parse(url);
    if (downloads.closing || win.isDestroyed() || source !== win.webContents || !isStudioSite(source.getURL()) ||
        !target || target.username || target.password) {
      event.preventDefault();
      return;
    }
    // Chromium owns blob URLs and authenticated same-origin exports, including Save As.
    if ((target.protocol === "blob:" || target.protocol === "https:") &&
        target.origin === new URL(source.getURL()).origin) {
      let transfer: ReturnType<typeof feedback.start> | undefined;
      function progress(_: Electron.Event, state: string): void {
        // A resumable interruption need not be followed by done.
        if (state === "interrupted") {
          transfer?.finish({ state: "failed" });
          transfer = undefined;
          return;
        }
        transfer ??= feedback.start();
        transfer.progress(item.getReceivedBytes(), item.getTotalBytes());
      }
      progress(event, "progressing");
      item.on("updated", progress);
      item.once("done", (_, state) => {
        item.off("updated", progress);
        if (!transfer && state !== "completed") return;
        (transfer ?? feedback.start()).finish(state === "completed" ? { state, path: item.getSavePath() }
          : { state: state === "cancelled" ? "cancelled" : "failed" });
      });
      return;
    }
    const filename = suggestion(item.getFilename());
    event.preventDefault();
    if (downloads.pending || target.protocol !== "https:" || !origins.includes(target.origin)) return;
    const transfer = feedback.start();
    downloads.pending = save(url, filename, transfer.progress).then(async result => {
      transfer.finish(result ? { state: "completed", path: result.path } : { state: "cancelled" });
      if (result?.copy && !downloads.closing && !win.isDestroyed()) {
        const zh = app.getLocale().startsWith("zh");
        await dialog.showMessageBox(win, {
          type: "none", message: zh ? "已保留原文件。副本已保存到" : "Original kept. Copy saved to",
          detail: result.path, buttons: [zh ? "好" : "OK"],
        });
      }
    }, () => {
      transfer.finish({ state: downloads.closing || win.isDestroyed() ? "cancelled" : "failed" });
      if (!downloads.closing && !win.isDestroyed()) dialog.showErrorBox(displayName, "Download failed / 下载失败");
    }).finally(() => { downloads.pending = undefined; });
    fireAndLog(downloads.pending, "download");
  }

  async function save(url: string, filename: string, progress: (received: number, total: number) => void): Promise<{ path: string; copy: boolean } | undefined> {
    const result = await dialog.showSaveDialog(win, { defaultPath: filename, properties: ["showOverwriteConfirmation", "dontAddToRecent"] });
    if (result.canceled || downloads.closing || win.isDestroyed()) return;
    const original = await lstat(result.filePath, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (downloads.closing || win.isDestroyed()) return;
    const zh = app.getLocale().startsWith("zh");
    if (original) {
      if (!original.isFile()) throw new Error("Invalid destination");
      const choice = await dialog.showMessageBox(win, {
        type: "none", defaultId: 0, cancelId: 0,
        message: zh ? "文件已存在，要另存副本吗？" : "File already exists. Save a copy?",
        detail: [result.filePath, original.size + " bytes", original.mtime.toLocaleString()].join("\n"),
        buttons: zh ? ["取消", "另存副本"] : ["Cancel", "Save a copy"],
      });
      if (choice.response !== 1 || downloads.closing || win.isDestroyed()) return;
    }
    const directory = await mkdtemp(join(dirname(result.filePath), ".od-download-"));
    const path = join(directory, "part");
    let copy: string | undefined;
    try {
      if (downloads.closing || win.isDestroyed()) return;
      const child = utilityProcess.fork(fileURLToPath(new URL("./download-worker.js", import.meta.url)), [], {
        session: isolated, env: {}, allowLoadingUnsignedLibraries: false, stdio: "ignore",
      });
      children.add(child);
      child.on("message", ({ received, total }) => progress(received, total));
      const code = await new Promise<number>(resolve => {
        child.once("exit", code => { children.delete(child); resolve(code); });
        child.once("spawn", () => child.postMessage({ url, path }));
      });
      if (code !== 0) throw new Error("Transfer failed");
      // Link is exclusive even if another editor saves immediately before publication.
      const { dir, name, ext } = parse(result.filePath);
      for (let index = original ? 1 : 0; index <= 999; index++) {
        if (downloads.closing || win.isDestroyed()) return;
        const destination = index ? join(dir, `${name} (${index})${ext}`) : result.filePath;
        try {
          await link(path, destination);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST" && index < 999) continue;
          throw error;
        }
        if (index) copy = destination;
        break;
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    if (downloads.closing || win.isDestroyed()) return;
    return { path: copy ?? result.filePath, copy: !!copy };
  }
  return downloads;
}
