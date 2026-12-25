import { net, Notification, powerMonitor, type BrowserWindow, type Session } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type { DesktopShellRuntime } from "./main.js";
import { attachJobChannel } from "./job-channel.js";
import { observeJobs, studioBase, type JobEvidence } from "./job-evidence.js";
import type { windowProgress } from "./job-feedback.js";
import { JobReports, type ResponseEvidence } from "./job-reports.js";
import { attachJobReturn } from "./job-return.js";
import { reportWindow } from "./job-window.js";
import { useChinese } from "./native-options.js";
import { taskNotificationsEnabled } from "./preferences.js";
import { bundledReportSource, reportCheckpoint, watchReportPolicy, type ReportSource } from "./report-policy.js";

const identity = z.object({
  authenticated: z.literal(true), user: z.object({ id: z.string().min(1) }), activeWorkspaceId: z.string().min(1),
});

async function workspace(profile: Session, page: string, account: string): Promise<string | null> {
  const url = new URL("auth/me", studioBase(page)).href;
  const response = await profile.fetch(url, {
    credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true,
    signal: AbortSignal.timeout(5000),
  });
  if (response.status !== 200 || response.redirected || response.url !== url) return null;
  if (!response.body) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > 262144) return null;
    chunks.push(chunk);
  }
  const data = identity.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  return data.user.id === account ? data.activeWorkspaceId : null;
}

interface Jobs {
  attach(win: BrowserWindow, progress: ReturnType<typeof windowProgress>): () => void;
}

export function desktopJobs(runtime: DesktopShellRuntime, source: ReportSource | null = bundledReportSource): Jobs | undefined {
  if (!source || runtime.getState().boot.safeModeActive) return;
  const live = new Map<string, JobEvidence>();
  const resets = new Set<() => void>();
  let checking: Promise<void> | undefined;
  const policy = watchReportPolicy(source, {
    ...reportCheckpoint(join(runtime.dataRootDir, "job-policy.json")),
    now: Date.now, mdm: () => undefined, fetch: (url, init) => net.fetch(url, { ...init, bypassCustomProtocolHandlers: true }),
    revoke() { for (const reset of resets) reset(); },
  });
  const reports = new JobReports({
    policy: policy.current,
    now: () => Math.round(performance.now()),
    enabled: () => !checking && taskNotificationsEnabled() && Notification.isSupported(),
    chinese: useChinese,
    resumed: () => checking,
    track: ({ partition }, id) => live.get(partition)?.track(id),
    forget: ({ partition }, id) => live.get(partition)?.forget(id),
    confirmed: ({ partition }, input) => live.get(partition)?.confirm(input) ?? false,
  });
  function refresh() {
    // Pause admission immediately. A failed or changed pair tears down the
    // document. Only an identical, freshly verified grant may resume in place.
    checking ??= policy.refresh().finally(() => { checking = undefined; });
  }
  powerMonitor.on("resume", refresh);
  runtime.appScope.addCleanup(() => {
    powerMonitor.off("resume", refresh);
    policy.dispose();
  });
  return {
    attach(win, progress) {
      const view = win.webContents, profile = view.session, partition = randomUUID();
      let generation = 0, workspaceId: string | null = null;
      let invalidate: (() => void) | undefined;
      let channel: ReturnType<typeof attachJobChannel> | undefined;
      let stopReturn: (() => void) | undefined;
      const binding = reportWindow(win, {
        session: profile, partition, state: runtime.getState, workspace: () => workspaceId,
        isolated: () => {
          const main = view.mainFrame;
          return live.has(partition) && main.framesInSubtree.every(frame => frame === main ||
            (frame.origin !== main.origin && !frame.url.startsWith("about:")));
        },
        notification: title => new Notification({ title }),
        onSwitchStart(listener) {
          invalidate = listener;
          return () => { invalidate = undefined; };
        },
      }, progress);
      const registration = reports.register(binding);
      function clear() {
        generation++;
        workspaceId = null;
        stopReturn?.();
        stopReturn = undefined;
        channel?.close();
        channel = undefined;
        const observer = live.get(partition);
        live.delete(partition);
        observer?.close();
        invalidate?.();
      }
      resets.add(clear);
      function navigate(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
        if (!event.isMainFrame) return;
        clear();
        const { session, boot, quit } = runtime.getState();
        const grant = policy.current();
        const account = session.activeAccountId;
        const url = event.url;
        if (checking || event.isSameDocument || !account || boot.safeModeActive || quit.phase !== "Idle" ||
            session.phase !== "Active" || !grant?.reportDocuments?.includes(url)) return;
        const ticket = generation;
        function revoke() { if (ticket === generation) clear(); }
        async function admit(response: ResponseEvidence) {
          if (ticket !== generation || !account || !grant) return;
          const id = await workspace(profile, url, account);
          if (ticket !== generation) return;
          const current = runtime.getState().session;
          if (!id || current.activeAccountId !== account || current.hydrationId !== session.hydrationId ||
              grant.effectivePolicyDigest !== policy.current()?.effectivePolicyDigest) return revoke();
          workspaceId = id;
          const port = registration.begin(response.requestId)(response);
          if (!port) return revoke();
          channel = attachJobChannel(view, port, revoke);
          stopReturn = attachJobReturn(win, powerMonitor, () => {
            void Promise.resolve(checking).then(() => {
              if (ticket === generation && !checking) channel?.reconcile();
            });
          });
        }
        try {
          live.set(partition, observeJobs(view, url, partition, r => void admit(r).catch(revoke), revoke));
        } catch { revoke(); }
      }
      function changed(_: Electron.Event, cookie: Electron.Cookie) {
        if (cookie.name === "om_session") clear();
      }
      view.on("did-start-navigation", navigate);
      view.on("render-process-gone", clear);
      profile.cookies.on("changed", changed);
      win.once("closed", () => {
        clear();
        resets.delete(clear);
        registration.dispose();
        view.off("did-start-navigation", navigate);
        view.off("render-process-gone", clear);
        profile.cookies.off("changed", changed);
      });
      return clear;
    },
  };
}
