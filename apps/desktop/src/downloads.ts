import { displayName } from "./next-identity.js";
import { app, dialog, session, utilityProcess, type BrowserWindow, type UtilityProcess } from "electron";
import { link, lstat, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { fireAndLog } from "@open-design/desktop-adapters";
import { attachDownloadFeedback } from "./download-feedback.js";
import { isStudioSite } from "./studio.js";

export interface Downloads {
  readonly saveCount: number;
  readonly directCount: number;
  offerInterruptedDownload(): boolean;
  children: Set<UtilityProcess>;
  pending: Promise<void> | undefined;
  closing: boolean;
  suspend(): void;
  restore(): void;
  admissions?: number;
  disposeFeedback(): void;
}

function suggestion(raw: string): string {
  const name = raw.replace(/[\\/:*?"<>|\p{Bidi_Control}\p{Cc}]/gu, "_").replace(/[. ]+$/, "");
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
  let suspended: PromiseWithResolvers<void> | undefined;
  function suspend(): void {
    suspended ??= Promise.withResolvers<void>();
    feedback.retireNotices();
  }
  function restore(): void {
    suspended?.resolve();
    suspended = undefined;
  }
  async function waitForEditor(): Promise<void> {
    while (suspended) await suspended.promise;
  }
  const direct = new Set<Electron.DownloadItem>();
  const interrupted = new Set<Electron.DownloadItem>();
  function offerInterruptedDownload(): boolean {
    const item = interrupted.values().next().value;
    if (!item || !direct.has(item)) return false;
    const zh = app.getLocale().startsWith("zh");
    const name = suggestion(parse(item.getFilename()).base);
    const buttons = zh ? ["稍后处理", "取消下载"] : ["Later", "Cancel download"];
    if (item.canResume()) buttons.push(zh ? "继续下载" : "Resume download");
    fireAndLog(dialog.showMessageBox(win, {
      message: zh ? "下载中断，更新已暂停" : "Update paused for an interrupted download",
      detail: name + "\n" + (zh ? "请取消下载或等下载完成后，在「帮助」中再次检查更新。" :
        "Cancel the download or wait for it to finish, then check for updates again in Help."),
      buttons, defaultId: 0, cancelId: 0, noLink: true,
    }).then(({ response }) => {
      if (!interrupted.has(item) || !direct.has(item) || downloads.closing || win.isDestroyed()) return;
      if (response === 1) item.cancel();
      if (response === 2 && item.canResume()) item.resume();
    }), "download_interrupted");
    return true;
  }
  function disposeFeedback(): void {
    restore();
    interrupted.clear();
    feedback.reset();
    for (const item of direct) {
      direct.delete(item);
      try { item.cancel(); } catch { /* Chromium already destroyed the item. */ }
    }
    saves.length = 0;
  }
  const downloads: Downloads = {
    suspend, restore,
    get saveCount() { return saves.length; },
    get directCount() { return direct.size; }, offerInterruptedDownload, children, pending: undefined, closing: false, disposeFeedback,
  };
  const saves: { url: string; filename: string; owner: number }[] = [];
  const profile = win.webContents.session;
  profile.on("will-download", onDownload);
  win.once("closed", () => {
    profile.off("will-download", onDownload);
    disposeFeedback();
  });
  function onDownload(event: Electron.Event, item: Electron.DownloadItem, source: Electron.WebContents): void {
    const url = item.getURL();
    const target = URL.parse(url);
    if (suspended || downloads.closing || win.isDestroyed() || source !== win.webContents || !isStudioSite(source.getURL()) ||
        item.getInitiatorOrigin() !== new URL(source.getURL()).origin || !target || target.username || target.password) {
      event.preventDefault();
      return;
    }
    // A native dialog can run a nested event loop. A new request invalidates
    // consent even if an earlier download finished and the count is unchanged.
    const owner = feedback.generation;
    downloads.admissions = (downloads.admissions ?? 0) + 1;
    // Chromium owns blob URLs and authenticated same-origin exports, including Save As.
    if ((target.protocol === "blob:" || target.protocol === "https:") &&
        target.origin === new URL(source.getURL()).origin) {
      direct.add(item);
      let transfer: ReturnType<typeof feedback.start> | undefined;
      function progress(_: Electron.Event, state: string): void {
        if (!direct.has(item)) return;
        // A resumable interruption need not be followed by done.
        if (state === "interrupted") {
          interrupted.add(item);
          transfer?.finish({ state: "failed" });
          transfer = undefined;
          return;
        }
        interrupted.delete(item);
        if (item.isPaused()) return;
        transfer ??= feedback.start(owner);
        transfer.progress(item.getReceivedBytes(), item.getTotalBytes());
      }
      progress(event, "progressing");
      item.on("updated", progress);
      item.once("done", (_, state) => {
        item.off("updated", progress);
        interrupted.delete(item);
        if (!direct.delete(item)) return;
        if (!transfer && state !== "completed") return;
        (transfer ?? feedback.start(owner)).finish(state === "completed" ? { state, path: item.getSavePath() }
          : { state: state === "cancelled" ? "cancelled" : "failed" });
      });
      return;
    }
    const filename = suggestion(item.getFilename());
    event.preventDefault();
    if (target.protocol !== "https:" || !origins.includes(target.origin)) return;
    if (downloads.pending) return;
    const request = { url, filename, owner };
    saves.push(request);
    const stale = () => saves[0] !== request || downloads.closing || win.isDestroyed();
    downloads.pending = save(url, filename, owner, stale).then(async copy => {
      if (copy && !suspended && !stale()) {
        const zh = app.getLocale().startsWith("zh");
        await dialog.showMessageBox(win, {
          type: "none", message: zh ? "已保留原文件。副本已保存到" : "Original kept. Copy saved to",
          detail: copy, buttons: [zh ? "好" : "OK"],
        });
      }
    }, () => {
      if (!suspended && !stale()) dialog.showErrorBox(displayName, "Download failed / 下载失败");
    }).finally(() => {
      saves.length = 0;
      downloads.pending = undefined;
    });
    fireAndLog(downloads.pending, "download");
  }

  async function save(url: string, filename: string, owner: number, stale: () => boolean): Promise<string | undefined> {
    const result = await dialog.showSaveDialog(win, { defaultPath: filename, properties: ["showOverwriteConfirmation", "dontAddToRecent"] });
    if (result.canceled || stale()) return;
    const original = await lstat(result.filePath, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    while (suspended) await suspended.promise;
    if (stale()) return;
    const zh = app.getLocale().startsWith("zh");
    if (original) {
      if (!original.isFile()) throw new Error("Invalid destination");
      const choice = await dialog.showMessageBox(win, {
        type: "none", defaultId: 0, cancelId: 0,
        message: zh ? "文件已存在，要另存副本吗？" : "File already exists. Save a copy?",
        detail: [result.filePath, original.size + " bytes", original.mtime.toLocaleString()].join("\n"),
        buttons: zh ? ["取消", "另存副本"] : ["Cancel", "Save a copy"],
      });
      if (choice.response !== 1 || stale()) return;
    }
    const directory = await mkdtemp(join(dirname(result.filePath), ".od-download-"));
    const path = join(directory, "part");
    let transfer: ReturnType<typeof feedback.start> | undefined;
    try {
      if (stale()) return;
      await waitForEditor();
      if (stale()) return;
      transfer = feedback.start(owner);
      const child = utilityProcess.fork(fileURLToPath(new URL("./download-worker.js", import.meta.url)), [], {
        session: isolated, env: {}, allowLoadingUnsignedLibraries: false, stdio: "ignore",
      });
      children.add(child);
      child.on("message", ({ received, total }) => transfer?.progress(received, total));
      const code = await new Promise<number>(resolve => {
        child.once("exit", code => { children.delete(child); resolve(code); });
        child.once("spawn", () => child.postMessage({ url, path }));
      });
      if (code !== 0) throw new Error("Transfer failed");
      // Link is exclusive even if another editor saves immediately before publication.
      const { dir, name, ext } = parse(result.filePath);
      for (let index = original ? 1 : 0; index <= 999; index++) {
        if (stale()) return;
        const destination = index ? join(dir, `${name} (${index})${ext}`) : result.filePath;
        try {
          await link(path, destination);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST" && index < 999) continue;
          throw error;
        }
        if (stale()) return;
        const showCopy = index > 0 && win.isFocused();
        transfer.finish({ state: "completed", path: destination });
        return showCopy ? destination : undefined;
      }
    } catch (error) {
      transfer?.finish({ state: stale() ? "cancelled" : "failed" });
      throw error;
    } finally {
      if (stale()) transfer?.finish({ state: "cancelled" });
      await rm(directory, { recursive: true, force: true });
    }
  }
  return downloads;
}
