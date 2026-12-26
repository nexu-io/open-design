import { downloadIdentity } from "./download-identity.js";
import storageCopy from "./storage-copy.json" with { type: "json" };
import { checkDestination } from "./storage-check.js";
import { probeFolder } from "./download-folder.js";
import { storageFailure, type StorageFailure } from "./storage-errors.js";
import type { windowProgress } from "./job-feedback.js";
import type { PartialDownload } from "./download-worker.js";
import { useChinese as chinese, downloadPath, options } from "./native-options.js";
import { displayName } from "./next-identity.js";
import { dialog, net, session, utilityProcess, type BrowserWindow, type UtilityProcess } from "electron";
import { link, lstat, mkdtemp, open, rm, rmdir } from "node:fs/promises";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { fireAndLog } from "@open-design/desktop-adapters";
import { attachDownloadFeedback } from "./download-feedback.js";
import { isStudioSite } from "./studio.js";

class SaveFailure extends Error {
  readonly reason: StorageFailure;
  constructor(reason: StorageFailure) { super(); this.reason = reason; }
}

// A retry can save into this directory while the previous cleanup is stalled.
// Remove only this attempt's part and let the filesystem enforce emptiness.
interface Part { path: string; directoryId: string; fileId?: string }

async function matches(path: string, id: string | undefined, directory = false): Promise<boolean> {
  if (!id) return false;
  const stat = await lstat(path, { bigint: true });
  return (directory ? stat.isDirectory() : stat.isFile()) && downloadIdentity(stat) === id;
}

async function removePart({ path, directoryId, fileId }: Part, keepDirectory = false): Promise<void> {
  if (!await matches(dirname(path), directoryId, true)) return;
  if (fileId) {
    if (!await matches(path, fileId)) return;
    await rm(path, { force: true });
  }
  if (keepDirectory || !await matches(dirname(path), directoryId, true)) return;
  try { await rmdir(dirname(path)); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") throw error;
  }
}

async function cleanupDownload(part: Part): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<"timeout">(resolve => {
    timer = setTimeout(() => resolve("timeout"), 250);
  });
  try {
    const result = await Promise.race([removePart(part), deadline]);
    if (result === "timeout") console.warn("Download cleanup failed", result);
  } catch (error) {
    console.warn("Download cleanup failed", storageFailure(error) ?? "unknown");
  } finally { clearTimeout(timer); }
}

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

type DownloadHandler = (event: Electron.Event, item: Electron.DownloadItem, source: Electron.WebContents) => void;
const sources = new WeakMap<Electron.Session, { handlers: Map<Electron.WebContents, DownloadHandler>; route: DownloadHandler }>();

function attachDownloadSource(win: BrowserWindow, handler: DownloadHandler): () => void {
  const owner = win.webContents;
  const profile = owner.session;
  let entry = sources.get(profile);
  if (!entry) {
    const handlers = new Map<Electron.WebContents, DownloadHandler>();
    const route: DownloadHandler = (event, item, source) => {
      const handle = handlers.get(source);
      if (handle) handle(event, item, source);
      else event.preventDefault();
    };
    profile.on("will-download", route);
    entry = { handlers, route };
    sources.set(profile, entry);
  }
  entry.handlers.set(owner, handler);
  return () => {
    entry.handlers.delete(owner);
    if (!entry.handlers.size) {
      profile.off("will-download", entry.route);
      sources.delete(profile);
    }
  };
}

export function attachDownloads(win: BrowserWindow, origins: readonly string[], bar?: ReturnType<typeof windowProgress>): Downloads {
  const refreshFolder = () => {
    const directory = options().directory;
    if (directory) void probeFolder(directory);
  };
  refreshFolder();
  win.on("focus", refreshFolder);
  const children = new Set<UtilityProcess>();
  const isolated = session.fromPartition("transfer", { cache: false });
  isolated.webRequest.onHeadersReceived((details, done) => {
    const headers = Object.entries(details.responseHeaders ?? {}).filter(([key]) => key.toLowerCase() !== "set-cookie");
    done({ responseHeaders: Object.fromEntries(headers) });
  });
  const feedback = attachDownloadFeedback(win, bar);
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
  // Serialize recovery choices across Chromium and utility-process downloads.
  let lastPrompt: Promise<void> | undefined;
  async function ask(valid: () => boolean, options: Electron.MessageBoxOptions): Promise<number | undefined> {
    const before = lastPrompt;
    const turn = Promise.withResolvers<void>();
    lastPrompt = turn.promise;
    try {
      if (before) await before;
      while (suspended) await suspended.promise;
      if (!valid()) return;
      while (valid()) {
        const generation = feedback.generation;
        const { response } = await dialog.showMessageBox(win, options);
        if (generation === feedback.generation && valid()) return response;
        await waitForEditor();
      }
    } finally {
      turn.resolve();
      if (lastPrompt === turn.promise) lastPrompt = undefined;
    }
  }
  const direct = new Set<Electron.DownloadItem>();
  type Interruption = { offered?: boolean; asking?: boolean; retry?: NodeJS.Timeout };
  const interrupted = new Map<Electron.DownloadItem, Interruption>();
  function forget(item: Electron.DownloadItem): void {
    clearTimeout(interrupted.get(item)?.retry);
    interrupted.delete(item);
  }
  function exportAgain(): void {
    if (!suspended && !downloads.closing && !win.isDestroyed()) dialog.showErrorBox(displayName, chinese()
      ? "下载无法继续，请重新导出。" : "Download cannot resume. Export again.");
  }
  function offerInterruptedDownload(): boolean {
    return offer(interrupted.keys().next().value, true);
  }
  function offer(item: Electron.DownloadItem | undefined, update: boolean): boolean {
    if (!item) return false;
    const current = interrupted.get(item);
    if (!current || downloads.closing || win.isDestroyed()) return false;
    if (current.asking) return true;
    current.offered = current.asking = true;
    const zh = chinese();
    const valid = () => interrupted.get(item) === current && !downloads.closing && !win.isDestroyed();
    const resume = (): void => {
      if (!valid()) return;
      if (suspended || !net.isOnline()) {
        current.retry = setTimeout(resume, 1000);
        return;
      }
      try {
        if (item.canResume()) {
          forget(item);
          item.resume();
          return;
        }
      } catch { /* Chromium may have lost its partial file. */ }
      forget(item);
      item.cancel();
      exportAgain();
    };
    const buttons = update
      ? (zh ? ["稍后处理", "取消下载", "继续下载"] : ["Later", "Cancel download", "Resume download"])
      : (zh ? ["继续下载", "取消下载"] : ["Resume download", "Cancel download"]);
    fireAndLog(ask(valid, {
      message: update ? (zh ? "下载中断，更新已暂停" : "Update paused for an interrupted download")
        : (zh ? "下载中断" : "Download interrupted"),
      detail: suggestion(parse(item.getFilename()).base) + "\n" + (zh
        ? "选择继续后，联网时将尝试续传。" : "Choose Resume to retry when online."),
      buttons, defaultId: 0, cancelId: update ? 0 : 1, noLink: true,
    }).then(response => {
      if (response === undefined || !valid()) return;
      if (update && response === 0) return;
      clearTimeout(current.retry);
      if (response === (update ? 2 : 0)) resume();
      else item.cancel();
    }).finally(() => { current.asking = false; }), "download_interrupted");
    return true;
  }
  function disposeFeedback(): void {
    restore();
    for (const entry of interrupted.values()) clearTimeout(entry.retry);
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
  const saves: { url: string; filename: string; owner: number; retry?: boolean }[] = [];
  const detach = attachDownloadSource(win, onDownload);
  win.once("closed", () => {
    win.off("focus", refreshFolder);
    detach();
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
      refreshFolder();
      item.setSaveDialogOptions({
        defaultPath: downloadPath(win, suggestion(item.getFilename())),
        properties: ["showOverwriteConfirmation", "dontAddToRecent"],
      });
      direct.add(item);
      // Chromium may retry without an interrupted event and accept a 206
      // even when the server ignored If-Range. Stop before publication.
      const validator = item.getETag?.();
      let changed = false;
      let transfer: ReturnType<typeof feedback.start> | undefined;
      function progress(_: Electron.Event, state: string): void {
        if (!direct.has(item) || changed) return;
        if (validator && item.getETag() !== validator) {
          changed = true;
          // Cancelling inside Chromium's update observer re-enters that observer.
          setImmediate(() => {
            if (!direct.has(item)) return;
            item.cancel();
            exportAgain();
          });
          return;
        }
        // A resumable interruption need not be followed by done.
        if (state === "interrupted") {
          if (interrupted.has(item)) return;
          const current: Interruption = {};
          interrupted.set(item, current);
          setImmediate(() => {
            if (!current.offered && interrupted.get(item) === current) offer(item, false);
          });
          transfer?.finish({ state: "failed" });
          transfer = undefined;
          return;
        }
        forget(item);
        if (item.isPaused()) return;
        transfer ??= feedback.start(owner);
        transfer.progress(item.getReceivedBytes(), item.getTotalBytes());
      }
      progress(event, "progressing");
      item.on("updated", progress);
      item.once("done", (_, state) => {
        item.off("updated", progress);
        forget(item);
        if (!direct.delete(item)) return;
        if (state === "interrupted") {
          transfer?.finish({ state: "failed" });
          const path = item.getSavePath();
          if (!path) return exportAgain();
          const bytes = item.getTotalBytes() - item.getReceivedBytes();
          fireAndLog(checkDestination(dirname(path), bytes).then(reason => {
            if (owner !== feedback.generation || suspended || downloads.closing || win.isDestroyed()) return;
            if (!reason) return exportAgain();
            const text = chinese() ? storageCopy.zh : storageCopy.en;
            dialog.showErrorBox(displayName, text.saveReason[reason] + text.exportAgain);
          }), "download_destination");
          return;
        }
        if (!transfer && state !== "completed") return;
        (transfer ?? feedback.start(owner)).finish(state === "completed" ? { state, path: item.getSavePath() }
          : { state: state === "cancelled" ? "cancelled" : "failed" });
      });
      return;
    }
    const filename = suggestion(item.getFilename());
    event.preventDefault();
    if (target.protocol !== "https:" || !origins.includes(target.origin)) return;
    if (saves.length >= 8) {
      dialog.showErrorBox(displayName, chinese()
        ? "下载队列已满，请稍后重试。" : "Download queue full. Try again later.");
      return;
    }
    saves.push({ url, filename, owner });
    if (!downloads.pending) {
      downloads.pending = drain();
      fireAndLog(downloads.pending, "download");
    }
  }

  const cleaning = new Set<Promise<void>>();
  async function drain(): Promise<void> {
    try {
      while (saves.length && !downloads.closing && !win.isDestroyed()) {
        if (suspended) {
          await suspended.promise;
          continue;
        }
        const request = saves[0]!;
        const stale = () => saves[0] !== request || downloads.closing || win.isDestroyed();
        const zh = chinese();
        try {
          const copy = await save(request, stale, zh);
          if (copy && !suspended && !stale()) await dialog.showMessageBox(win, {
            type: "none", message: zh ? "已保留原文件。副本已保存到" : "Original kept. Copy saved to",
            detail: copy, buttons: [zh ? "好" : "OK"],
          });
        } catch (error) {
          const reason = error instanceof SaveFailure ? error.reason : storageFailure(error);
          if (reason) {
            const text = zh ? storageCopy.zh : storageCopy.en;
            const response = await ask(() => !stale(), {
              type: "error", message: text.saveReason[reason], buttons: text.saveButtons,
              defaultId: 0, cancelId: 1, noLink: true,
            }).catch(() => {
              // fail-open: a dismissed native sheet must never retry a write.
              return 1;
            });
            if (response === 0 && !stale()) {
              request.retry = true;
              continue;
            }
          } else if (!suspended && !stale()) dialog.showErrorBox(displayName, zh
            ? "下载失败，链接可能已过期。请重新导出。" : "Download failed. The link may have expired. Export again.");
        }
        if (saves[0] === request) saves.shift();
      }
    } finally {
      // Release the queue first, including for new admissions during cleanup.
      downloads.pending = undefined;
      await Promise.all(cleaning);
    }
  }

  async function save(request: typeof saves[number], stale: () => boolean, zh: boolean): Promise<string | undefined> {
    const { url, filename, owner, retry } = request;
    const directoryHint = options().directory;
    if (!retry && directoryHint) {
      await probeFolder(directoryHint);
      await waitForEditor();
      if (stale()) return;
    }
    const result = await dialog.showSaveDialog(win, {
      defaultPath: retry ? filename : downloadPath(win, filename),
      properties: ["showOverwriteConfirmation", "dontAddToRecent"],
    });
    if (result.canceled || stale()) return;
    const original = await lstat(result.filePath, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    while (suspended) await suspended.promise;
    if (stale()) return;
    if (original) {
      if (!original.isFile()) throw new Error("Invalid destination");
      const choice = await dialog.showMessageBox(win, {
        type: "none", defaultId: 0, cancelId: 0,
        message: zh ? "文件已存在，要另存副本吗？" : "File already exists. Save a copy?",
        detail: [result.filePath, original.size + " bytes", original.mtime.toLocaleString(zh ? "zh-CN" : "en")].join("\n"),
        buttons: zh ? ["取消", "另存副本"] : ["Cancel", "Save a copy"],
      });
      if (choice.response !== 1 || stale()) return;
    }
    const directory = await mkdtemp(join(dirname(result.filePath), ".od-download-"));
    const stat = await lstat(directory, { bigint: true });
    const directoryId = downloadIdentity(stat);
    if (!stat.isDirectory() || !directoryId) throw Error("Unverified download directory");
    let part: Part = { path: join(directory, "part"), directoryId };
    let transfer: ReturnType<typeof feedback.start> | undefined;
    try {
      let partial: PartialDownload | undefined;
      let attempt = 0;
      for (;;) {
        await waitForEditor();
        if (stale()) return;
        const { path } = part;
        if (!await matches(directory, directoryId, true)) throw Error("Download directory changed");
        if (!partial) {
          const handle = await open(path, "wx", 0o600);
          try {
            const id = downloadIdentity(await handle.stat({ bigint: true }));
            if (!id) throw Error("Unverified download file");
            part.fileId = id;
          } finally { await handle.close(); }
        }
        if (stale()) return;
        transfer = feedback.start(owner);
        const child = utilityProcess.fork(fileURLToPath(new URL("./download-worker.js", import.meta.url)), [], {
          session: isolated, env: {}, allowLoadingUnsignedLibraries: false, stdio: "ignore",
        });
        children.add(child);
        let next: PartialDownload | undefined;
        let result: string | undefined;
        let failure: StorageFailure | undefined;
        child.on("message", message => {
          if (message.result) {
            result = message.result;
            next = message.partial;
            if (["full", "readonly", "denied"].includes(message.reason)) failure = message.reason;
          } else transfer?.progress(message.received, message.total);
        });
        const code = await new Promise<number>(resolve => {
          child.once("exit", code => { children.delete(child); resolve(code); });
          child.once("spawn", () => child.postMessage({ url, path, partial, fileId: part.fileId }));
        });
        // A clean exit alone cannot authorize publishing a partial file.
        if (code !== 0) throw Error("Worker exited unexpectedly");
        if (result === "failed" && failure) throw new SaveFailure(failure);
        if (result === "completed") break;
        if (result !== "interrupted") throw Error("Transfer failed");
        transfer.finish({ state: "failed" });
        const retry = next ? (zh ? "继续下载" : "Resume download") : (zh ? "重新下载" : "Download again");
        const response = await ask(() => !stale(), {
          message: zh ? "下载中断" : "Download interrupted", detail: filename,
          buttons: [retry, zh ? "取消下载" : "Cancel download"], defaultId: 0, cancelId: 1, noLink: true,
        });
        if (response !== 0 || stale()) return;
        partial = next;
        if (!partial) {
          await removePart(part, true);
          part = { path: join(directory, "part-" + ++attempt), directoryId };
        }
      }
      const { path } = part;
      if (!await matches(directory, directoryId, true) || !await matches(path, part.fileId)) throw Error("Download changed");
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
      const cleanup = cleanupDownload(part);
      cleaning.add(cleanup);
      void cleanup.then(() => cleaning.delete(cleanup));
    }
  }
  return downloads;
}
