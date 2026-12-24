import { app, dialog, type BrowserWindow } from "electron";
import { fireAndLog, parseExternalDeepLink, sanitizeProcessArgv } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { studio } from "./studio.js";

// Match the kernel's deferred queue. Reject overflow before dispatch so an
// accepted project is never silently evicted during account hydration.
const capacity = 16;
const projectLink = /^od:\/\/studio\/project\/[A-Za-z0-9_-]{1,128}$/;

export function registerOd(client: Pick<typeof app, "getApplicationNameForProtocol" | "setAsDefaultProtocolClient">): boolean {
  // Never replace an existing handler, including a 0.27.x installation.
  if (client.getApplicationNameForProtocol("od://studio")) return false;
  return client.setAsDefaultProtocolClient("od", process.execPath, process.platform === "win32" ? ["--"] : []);
}

export function attachLinks(cold: readonly string[]): {
  route(url: string): void;
  bind(runtime: DesktopShellRuntime, win: BrowserWindow, zh: boolean): void;
} {
  const pending = new Set<string>();
  let notice: "invalid" | "full" | undefined;
  let route: (url: string) => void;
  let receive = (raw: string) => {
    if (!allowed(raw)) notice ??= "invalid";
    else if (pending.size < capacity) pending.add(raw);
    else if (!pending.has(raw)) notice = "full";
  };
  function allowed(raw: string): boolean {
    const link = parseExternalDeepLink(raw, ["od"]);
    return link.ok && link.disposition === "focus-and-route" && projectLink.test(raw);
  }
  for (const raw of cold) receive(raw);
  app.on("open-url", (event, url) => { event.preventDefault(); receive(url); });
  app.on("second-instance", (_, argv) => {
    for (const url of sanitizeProcessArgv(argv, ["od"]).deepLinks) receive(url);
  });
  return {
    route: url => route(url),
    bind(runtime, win, zh) {
      if (app.isPackaged && app.name !== "Open Design Beta" && !process.argv.includes("--internal-install-smoke")) {
        try {
          if (!app.isDefaultProtocolClient("od") && !registerOd(app)) console.warn("od: handler unchanged");
        } catch { console.warn("od: registration unavailable"); }
      }
      type Session = ReturnType<DesktopShellRuntime["getState"]>["session"];
      // Keep the in-flight link in this map through confirmation and navigation.
      const prompts = new Map<string, Session>();
      let running = false;
      let overflowReported = notice === "full";
      let lastNotice = -Infinity;

      function current(owner: Session): boolean {
        const { quit, session, boot } = runtime.getState();
        return !win.isDestroyed() && quit.phase === "Idle" && !boot.safeModeActive &&
          session.activeAccountId === owner.activeAccountId && session.hydrationId === owner.hydrationId &&
          session.phase === owner.phase;
      }

      async function confirm(url: string, owner: Session): Promise<void> {
        if (!current(owner)) return warn("invalid");
        const target = new URL(new URL(url).pathname.slice(1), studio);
        const { response } = await dialog.showMessageBox(win, {
          message: zh ? "在 Studio 中打开链接？请先保存当前更改。" : "Open in Studio? Save current changes first.",
          detail: target.href, buttons: zh ? ["取消", "打开"] : ["Cancel", "Open"], defaultId: 0, cancelId: 0,
        });
        if (response !== 1) return;
        if (!current(owner)) return warn("invalid");
        await win.loadURL(target.href);
      }

      async function drain(): Promise<void> {
        try {
          while (!win.isDestroyed() && (notice || prompts.size)) {
            if (notice) {
              const full = notice === "full";
              notice = undefined;
              lastNotice = Infinity;
              await dialog.showMessageBox(win, {
                type: "warning",
                message: full
                  ? (zh ? "链接队列已满，超出的链接未加入。请稍后重试。" : "Link queue full. Extra links were skipped. Try again later.")
                  : (zh ? "部分链接无法打开，请在 Studio 中打开项目。" : "Some links could not be opened. Open the projects in Studio."),
              }).catch(() => undefined);
              lastNotice = performance.now();
              continue;
            }
            const [url, owner] = prompts.entries().next().value!;
            try { await confirm(url, owner); }
            catch { warn("invalid"); }
            finally { prompts.delete(url); }
          }
        } finally { running = false; }
      }
      function schedule(): void {
        if (running || win.isDestroyed()) return;
        running = true;
        // Coalesce a whole argv batch before opening the first native dialog.
        fireAndLog(Promise.resolve().then(drain), "studio-link");
      }
      function warn(kind: "invalid" | "full"): void {
        if (kind === "full") {
          if (overflowReported) return;
          overflowReported = true;
        } else if (performance.now() - lastNotice < 1500) return;
        if (!notice || kind === "full") notice = kind;
        schedule();
      }
      route = url => {
        if (prompts.has(url)) return;
        if (!allowed(url)) return warn("invalid");
        if (prompts.size >= capacity) return warn("full");
        prompts.set(url, runtime.getState().session);
        schedule();
      };
      function dispatch(raw: string, source: "cold" | "second-instance") {
        if (!allowed(raw)) return warn("invalid");
        const before = runtime.getState().session.deferredDeepLinks;
        if (prompts.has(raw) || before.includes(raw)) return;
        if (prompts.size + before.length >= capacity) return warn("full");
        if (source === "second-instance") overflowReported = false;
        const effects = runtime.dispatch({ type: "DEEPLINK", url: raw, source,
          monotonicNowMs: Math.round(performance.now()) });
        if (!effects.some(e => e.type === "ROUTE_DEEPLINK") &&
            !runtime.getState().session.deferredDeepLinks.includes(raw)) warn("invalid");
      }
      receive = raw => dispatch(raw, "second-instance");
      for (const raw of pending) dispatch(raw, "cold");
      pending.clear();
      if (notice) schedule();
    },
  };
}
