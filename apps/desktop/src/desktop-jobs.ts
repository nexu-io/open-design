import { cloud } from "./cloud.js";
import { app, net, Notification, powerMonitor, type BrowserWindow, type Session } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { JOB_REPORT_DOCUMENTS } from "@open-design/bridge-contract";
import { isJobDocumentInScope } from "@open-design/desktop-core";
import type { DesktopShellRuntime } from "./main.js";
import { isCloseProbe } from "./close.js";
import { attachJobChannel } from "./job-channel.js";
import { observeJobs, studioBase, type JobEvidence } from "./job-evidence.js";
import type { windowProgress } from "./job-feedback.js";
import { parseJobObject } from "./job-json.js";
import { JobReports, type ResponseEvidence } from "./job-reports.js";
import { attachJobReturn } from "./job-return.js";
import { jobLocation, reportWindow } from "./job-window.js";
import { useChinese } from "./native-options.js";
import { taskNotificationsEnabled } from "./preferences.js";
import { bundledReportSource, reportCheckpoint, watchReportPolicy, type ReportSource } from "./report-policy.js";

const identity = z.object({
  authenticated: z.literal(true), user: z.object({ id: z.string().min(1) }), activeWorkspaceId: z.string().min(1),
});

// Electron 46 net.fetch returns an empty response.url. Keep the original
// request identity and reject redirects at the native transport instead.
function requestJson(url: string, signal: AbortSignal, profile?: Session): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = net.request({
      url, redirect: "error", bypassCustomProtocolHandlers: true,
      headers: { "Cache-Control": "no-store" },
      ...(profile ? { session: profile, credentials: "include" } : { credentials: "omit" }),
    });
    function fail() {
      reject(Error("Desktop verification unavailable"));
      request.abort();
    }
    signal.addEventListener("abort", fail, { once: true });
    request.once("close", () => signal.removeEventListener("abort", fail));
    request.once("error", reject);
    request.once("response", response => {
      if (response.statusCode !== 200) return fail();
      const chunks: Uint8Array[] = [];
      let size = 0;
      response.on("data", chunk => {
        if ((size += chunk.length) > (profile ? 262144 : 1_048_576)) return fail();
        chunks.push(chunk);
      });
      response.once("error", fail);
      response.once("aborted", fail);
      response.once("end", () => resolve(Buffer.concat(chunks)));
    });
    request.end();
  });
}

export async function workspace(profile: Session, page: string, account: string, signal?: AbortSignal): Promise<string | null> {
  const url = new URL("auth/me", studioBase(page)).href;
  const timeout = AbortSignal.timeout(5000);
  const body = await requestJson(url, signal ? AbortSignal.any([signal, timeout]) : timeout, profile);
  const data = identity.parse(parseJobObject(new TextDecoder().decode(body)));
  return data.user.id === account ? data.activeWorkspaceId : null;
}

interface Jobs {
  clearAll(): void;
  attach(win: BrowserWindow, progress: ReturnType<typeof windowProgress>): () => void;
}

export function desktopJobs(runtime: DesktopShellRuntime, source: ReportSource | null = bundledReportSource): Jobs | undefined {
  if (cloud !== "production" || !source || runtime.getState().boot.safeModeActive) return;
  const pinned = source.builtInDefaults.reportDocuments?.filter(doc => JOB_REPORT_DOCUMENTS.includes(doc));
  if (!pinned?.length) return;
  const live = new Map<string, JobEvidence>();
  const resets = new Set<() => void>();
  let checking: Promise<void> | undefined;
  const policy = watchReportPolicy(source, {
    ...reportCheckpoint(join(runtime.dataRootDir, "job-policy.json")),
    now: Date.now, mdm: () => undefined,
    async fetch(url, init) {
      const bytes = await requestJson(url, init.signal!);
      return { status: 200, url, redirected: false, body: new Response(Buffer.from(bytes)).body };
    },
    revoke() { for (const reset of resets) reset(); },
  });
  let starting = true;
  void policy.ready.then(() => { starting = false; });
  const reports = new JobReports({
    policy: policy.current,
    now: () => Math.round(performance.now()),
    enabled: () => !checking && taskNotificationsEnabled() && Notification.isSupported(),
    chinese: useChinese,
    resumed: () => checking,
    polling: () => policy.pending,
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
    clearAll() { for (const reset of resets) reset(); },
    attach(win, progress) {
      const view = win.webContents, profile = view.session, partition = randomUUID();
      let generation = 0, route = 0, workspaceId: string | null = null;
      let handoff: Promise<void> | undefined;
      let movement = 0;
      let proof: ResponseEvidence | undefined;
      let enter: (() => void) | undefined;
      let invalidate: (() => void) | undefined;
      let channel: ReturnType<typeof attachJobChannel> | undefined;
      let stopReturn: (() => void) | undefined;
      const probing = (url: string) => isCloseProbe(view, url);
      const binding = reportWindow(win, {
        probing,
        session: profile, partition, state: runtime.getState, workspace: () => workspaceId,
        documentUrl: () => proof?.url, rechecking: () => handoff,
        isolated: () => {
          const main = view.mainFrame;
          return live.has(partition) && main.framesInSubtree.every(frame => frame === main ||
            (frame.origin !== main.origin && !frame.url.startsWith("about:")));
        },
        notification: title => new Notification({ title }),
        async verifyIdentity() {
          const account = runtime.getState().session.activeAccountId;
          if (!account || !workspaceId) return false;
          const visit = route;
          const [owns, id] = await Promise.all([
            live.get(partition)?.owns(), workspace(profile, view.getURL(), account),
          ]).catch(() => [false, null]);
          if (visit !== route) return false;
          if (owns && id && id === workspaceId) return true;
          clear();
          return false;
        },
        reveal(jobId) {
          if (process.platform === "darwin") app.focus({ steal: true });
          channel?.reveal(jobId);
        },
        onSwitchStart(listener) {
          invalidate = listener;
          return () => { invalidate = undefined; };
        },
      }, progress);
      const registration = reports.register(binding);
      function leave() {
        route++;
        workspaceId = null;
        handoff = undefined;
        stopReturn?.();
        stopReturn = undefined;
        channel?.close();
        channel = undefined;
        live.get(partition)?.reset();
        invalidate?.();
      }
      function clear() {
        generation++;
        enter = undefined;
        proof = undefined;
        leave();
        const observer = live.get(partition);
        live.delete(partition);
        observer?.close();
      }
      resets.add(clear);
      function navigate(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
        if (!event.isMainFrame || probing(event.url)) return;
        if (event.isSameDocument) {
          if (!isJobDocumentInScope(event.url)) return clear();
          if (!channel?.retains(jobLocation(event.url))) leave();
          return;
        }
        clear();
        const { session, boot, quit } = runtime.getState();
        // The initial navigation may finish before the policy request. Capture
        // only pinned shell evidence, then wait for a grant before identity or IPC.
        const candidates = starting ? pinned : policy.current()?.reportDocuments;
        const account = session.activeAccountId, url = event.url;
        const source = jobLocation(url);
        if (checking || !account || boot.safeModeActive || quit.phase !== "Idle" ||
            session.phase !== "Active" || !source || !candidates?.some(document =>
              document === source || studioBase(document).href === source)) return;
        const ticket = generation;
        function revoke() { if (ticket === generation) clear(); }
        async function admit(response: ResponseEvidence, visit: number) {
          await policy.ready;
          if (visit !== route || ticket !== generation) return;
          const grant = policy.current();
          if (!grant?.reportDocuments?.some(doc => doc === source || studioBase(doc).href === source)) return revoke();
          const location = jobLocation(view.getURL());
          if (!account || !grant.reportDocuments.includes(location)) return;
          const observer = live.get(partition);
          const owns = response.frame === view.mainFrame && await observer?.owns();
          if (visit !== route || ticket !== generation) return;
          if (!owns) return revoke();
          const id = await workspace(profile, url, account);
          if (visit !== route || ticket !== generation) return;
          const current = runtime.getState().session;
          if (!id || current.activeAccountId !== account || current.hydrationId !== session.hydrationId ||
              location !== jobLocation(view.getURL()) || grant.effectivePolicyDigest !== policy.current()?.effectivePolicyDigest)
            return revoke();
          workspaceId = id;
          const port = registration.begin(response.requestId)(response);
          if (!port) return revoke();
          channel = attachJobChannel(view, port, () => { if (visit === route) revoke(); });
          stopReturn = attachJobReturn(win, powerMonitor, () => {
            void Promise.all([checking, handoff]).then(() => {
              if (visit === route && !checking && !handoff && win.isFocused()) channel?.reconcile();
            });
          });
        }
        try {
          live.set(partition, observeJobs(view, url, partition, response => {
            if (ticket !== generation) return;
            proof = response;
            enter = () => {
              const visit = route;
              void admit(response, visit).catch(() => { if (visit === route) revoke(); });
            };
            enter();
          }, revoke, () => handoff));
        } catch { revoke(); }
      }
      function moved(_: Electron.Event, url: string, main: boolean) {
        if (!main) return;
        // Leaving the mount invalidates the document, including its re-entry callback.
        if (!isJobDocumentInScope(url)) return clear();
        const location = jobLocation(url);
        if (!channel?.retains(location)) {
          leave();
          enter?.();
          return;
        }
        // Preserve the isolated receiver and samples while rechecking the same
        // loader and session. No report can proceed on a changed workspace.
        const visit = route, account = runtime.getState().session.activeAccountId;
        if (!account || location !== jobLocation(view.getURL())) return clear();
        movement++;
        if (handoff) return;
        // Coalesce rapid history changes. Keep one barrier until the check for
        // the latest move finishes, so a slow earlier response cannot unblock it.
        handoff = (async () => {
          let step;
          do {
            step = movement;
            const [owns, id] = await Promise.all([live.get(partition)?.owns(), workspace(profile, url, account)]);
            if (visit !== route) return;
            if (!owns || !id || id !== workspaceId || !channel?.retains(jobLocation(view.getURL()))) return clear();
          } while (step !== movement);
          handoff = undefined;
        })().catch(() => { if (visit === route) clear(); });
      }
      function changed(_: Electron.Event, cookie: Electron.Cookie) {
        if (cookie.name === "om_session") clear();
      }
      view.on("did-start-navigation", navigate);
      view.on("did-navigate-in-page", moved);
      view.on("render-process-gone", clear);
      profile.cookies.on("changed", changed);
      win.once("closed", () => {
        clear();
        resets.delete(clear);
        registration.dispose();
        view.off("did-start-navigation", navigate);
        view.off("did-navigate-in-page", moved);
        view.off("render-process-gone", clear);
        profile.cookies.off("changed", changed);
      });
      return clear;
    },
  };
}
