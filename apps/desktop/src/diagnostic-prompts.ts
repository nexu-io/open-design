import { dialog, session, type BrowserWindow } from "electron";
import type { UploadHost } from "@open-design/desktop-adapters";
import catalog from "./i18n/diagnostics.json" with { type: "json" };

export function diagnosticPrompts(): { host: UploadHost; attach(win: BrowserWindow, zh: boolean): void } {
  const first = Promise.withResolvers<void>();
  let copy = catalog.en;
  let current: BrowserWindow | undefined;
  const usable = (win?: BrowserWindow): win is BrowserWindow =>
    !!win && !win.isDestroyed() && win.isVisible() && win.isEnabled();
  return {
    attach(win, zh) {
      copy = zh ? catalog.zh : catalog.en;
      const activate = () => { current = win; first.resolve(); };
      win.once("show", activate);
      win.on("focus", activate);
      win.once("closed", () => { if (current === win) current = undefined; });
    },
    host: {
      fetch: (url, options) => session.fromPartition("diagnostics", { cache: false })
        .fetch(url, { ...options, bypassCustomProtocolHandlers: true }),
      async notice(off) {
        await first.promise;
        const win = current;
        if (!usable(win)) return false;
        const { response } = await dialog.showMessageBox(win, {
          message: off ? copy.off : copy.on,
          detail: copy.detail, noLink: true, defaultId: 0, cancelId: off ? 0 : 1,
          buttons: off ? [copy.ok] : copy.defaults,
        });
        return !off && response === 0 && usable(win);
      },
      async ask(signal) {
        const win = current;
        if (!usable(win) || !win.isFocused() || signal.aborted) return "ignore";
        const { response } = await dialog.showMessageBox(win, {
          message: copy.request,
          detail: copy.scope,
          buttons: copy.decision,
          noLink: true, defaultId: 0, cancelId: 2, signal,
        });
        if (!usable(win) || signal.aborted || response === 2) return "ignore";
        return response === 1 ? "accept" : "decline";
      },
    },
  };
}
