import { app, clipboard, dialog, Menu, shell, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from "electron";
import { displayName } from "./next-identity.js";
import { paymentUrl } from "./payment.js";
import { isStudioSite, studio } from "./studio.js";

// Electron's Hunspell dictionaries otherwise download from Google's CDN.
// Apply before any account, sign-in or recovery renderer starts. macOS uses
// the system spellchecker and automatically chooses its languages.
export function configureSpelling(): void {
  if (process.platform !== "darwin") {
    // The enabled flag alone still starts dictionary downloads in Electron 46.
    app.on("session-created", profile => {
      profile.spellCheckerEnabled = false;
      profile.setSpellCheckerLanguages([]);
    });
  }
}

function linkActions(raw: string, source: string, main: boolean): { copy: string; open?: string } | undefined {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || !["http:", "https:"].includes(url.protocol)) return;
  const host = url.hostname.replace(/\.+$/, "");
  const canOpen = main && isStudioSite(source) && url.protocol === "https:";
  if (host === new URL(studio).hostname || host === "apps.open-design.ai") {
    // Only ordinary Studio routes can be copied verbatim. Never fall back to
    // the original URL on malformed billing handoffs or authentication links.
    if (isStudioSite(raw)) return { copy: url.href };
    const clean = paymentUrl(raw);
    if (!clean) return;
    return canOpen && source.startsWith(studio) ? { copy: clean, open: clean } : { copy: clean };
  }
  return canOpen ? { copy: url.href, open: url.href } : { copy: url.href };
}

function downloadable(raw: string, source: string, origins: readonly string[]): boolean {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || !isStudioSite(source)) return false;
  const same = url.origin === new URL(source).origin;
  return (url.protocol === "blob:" && same) || (url.protocol === "https:" && (same || origins.includes(url.origin)));
}

export function attachContextMenu(win: BrowserWindow, zh: boolean, origins: readonly string[]): void {
  const view = win.webContents;
  const recent = new Set<string>();
  // Chromium emits this event only when the page lets the default action run.
  view.on("context-menu", show);
  win.once("closed", () => view.off("context-menu", show));

  function show(event: Electron.Event, params: ContextMenuParams): void {
    if (event.defaultPrevented || params.mediaType === "canvas") return;
    const { frame, frameURL } = params;
    if (!frame) return;
    const live = () => !win.isDestroyed() && win.isEnabled() && !view.isDestroyed() && !view.isCrashed() &&
      !frame.isDestroyed() && !frame.detached && frame.url === frameURL;
    if (!live()) return;
    const source = view.getURL();
    const main = frame === view.mainFrame;
    const items: MenuItemConstructorOptions[] = [];
    function action(label: string, run: () => void, enabled = true): void {
      items.push({ label, enabled, click: () => {
        if (enabled && live() && view.getURL() === source && (!main || frame === view.mainFrame)) run();
      } });
    }
    function group(): void {
      if (items.length) items.push({ type: "separator" });
    }
    const flags = params.editFlags;
    if (params.isEditable) {
      if (params.misspelledWord && params.spellcheckEnabled && view.session.spellCheckerEnabled) {
        for (const word of params.dictionarySuggestions.slice(0, 5)) {
          action(word, () => view.replaceMisspelling(word));
        }
        action(zh ? "加入词典" : "Add to Dictionary", () => view.session.addWordToSpellCheckerDictionary(params.misspelledWord));
        group();
      }
      action(zh ? "撤销" : "Undo", () => view.undo(), flags.canUndo === true);
      action(zh ? "重做" : "Redo", () => view.redo(), flags.canRedo === true);
      group();
      action(zh ? "剪切" : "Cut", () => view.cut(), flags.canCut === true);
      action(zh ? "复制" : "Copy", () => view.copy(), flags.canCopy === true);
      action(zh ? "粘贴" : "Paste", () => view.paste(), flags.canPaste === true);
      action(zh ? "粘贴为纯文本" : "Paste as Plain Text", () => view.pasteAndMatchStyle(), flags.canPaste === true);
      action(zh ? "全选" : "Select All", () => view.selectAll(), flags.canSelectAll === true);
    } else if (params.selectionText.trim() && flags.canCopy) {
      action(zh ? "复制" : "Copy", () => view.copy());
    }
    if (params.mediaType === "image" && params.hasImageContents) {
      group();
      action(zh ? "复制图片" : "Copy Image", () => view.copyImageAt(params.x, params.y));
      if (main && downloadable(params.srcURL, source, origins)) {
        // Keep attachDownloads' will-download checks, including the final URL.
        action(zh ? "图片另存为…" : "Save Image As…", () => view.downloadURL(params.srcURL));
      }
    }
    const link = linkActions(params.linkURL, source, main);
    if (link) {
      group();
      action(zh ? "复制链接" : "Copy Link", () => {
        void clipboard.writeText(link.copy).catch(() => {
          if (live()) dialog.showErrorBox(displayName, zh ? "无法复制链接。" : "Could not copy the link.");
        });
      });
      const target = link.open;
      if (target) action(zh ? "在浏览器打开" : "Open in Browser", () => {
        if (recent.has(target)) return;
        recent.add(target);
        setTimeout(() => recent.delete(target), 1500).unref();
        void shell.openExternal(target).catch(() => {
          if (!live()) return;
          const fallback = paymentUrl(target) ? (zh ? "请前往 open-design.ai/pricing 操作。" : " Please visit open-design.ai/pricing.") : "";
          dialog.showErrorBox(displayName, (zh ? "无法打开浏览器。" : "Could not open the browser.") + fallback);
        });
      });
    }
    if (items.some(item => item.enabled)) Menu.buildFromTemplate(items).popup({ window: win, frame });
  }
}
