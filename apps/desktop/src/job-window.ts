import { revealEditor } from "./editor-visibility.js";
import type { BrowserWindow, Notification, Session } from "electron";
import type { KernelState } from "@open-design/desktop-core";
import { windowProgress } from "./job-feedback.js";
import type { JobReports } from "./job-reports.js";

interface StudioBinding {
  session: Session;
  partition: string;
  state(): KernelState;
  workspace(): string | null;
  rechecking?(): Promise<void> | undefined;
  documentUrl?(): string | undefined;
  isolated(): boolean;
  probing(url: string): boolean;
  onSwitchStart(listener: () => void): () => void;
  notification(title: string): Notification;
  verifyIdentity(action: "delivery" | "click"): Promise<boolean>;
  reveal(jobId: string): void;
}

// Installed only by the host for a registered Studio window. No renderer
// registration API. Correlation with a main-document request is separate.
export function reportWindow(
  win: BrowserWindow,
  host: StudioBinding,
  progress: ReturnType<typeof windowProgress>,
): Parameters<JobReports["register"]>[0] {
  const sender = win.webContents;
  return {
    view() {
      if (win.isDestroyed() || sender.isDestroyed() || sender.session !== host.session) return null;
      const { boot, session, quit } = host.state();
      const workspaceId = host.workspace();
      if (!workspaceId || !session.activeAccountId) return null;
      return {
        sender,
        mainFrame: sender.mainFrame,
        url: jobLocation(sender.getURL()),
        documentUrl: host.documentUrl?.(),
        partition: host.partition,
        studio: true,
        phase: session.phase,
        hydrationId: session.hydrationId,
        accountId: session.activeAccountId,
        workspaceId,
        isolated: host.isolated(),
        safeMode: boot.safeModeActive,
        quitting: quit.phase !== "Idle",
      };
    },
    rechecking: () => host.rechecking?.(),
    focused: () => win.isDestroyed() || win.isFocused(),
    verifyIdentity: host.verifyIdentity,
    focusOriginal(jobId) {
      if (win.isDestroyed()) return;
      revealEditor(win);
      host.reveal(jobId);
    },
    progress: progress.jobs,
    notify(title, click) {
      const note = host.notification(title);
      const forget = () => note.off("click", click);
      note.once("failed", forget);
      note.once("close", event => {
        // Windows keeps timed-out banners clickable in Notification Center.
        if (event?.reason !== "timedOut") forget();
      });
      const close = (): void => {
        forget();
        note.close();
      };
      note.once("click", click);
      try {
        note.show();
      } catch (error) {
        close();
        throw error;
      }
      return close;
    },
    onInvalidate(clear) {
      const start = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
        // desktopJobs checks same-document destinations against the live port.
        if (event.isMainFrame && !event.isSameDocument && !host.probing(event.url)) clear();
      };
      const off = host.onSwitchStart(clear);
      sender.on("did-start-navigation", start);
      sender.on("render-process-gone", clear);
      sender.on("destroyed", clear);
      win.on("closed", clear);
      return () => {
        off();
        sender.off("did-start-navigation", start);
        sender.off("render-process-gone", clear);
        sender.off("destroyed", clear);
        win.off("closed", clear);
      };
    },
  };
}

export function jobLocation(raw: string): string {
  const url = URL.parse(raw);
  if (!url || raw.includes("#") || url.username || url.password) return "";
  return url.origin + url.pathname;
}
