import { randomUUID } from "node:crypto";
import type { BrowserWindow } from "electron";
import { isPrivilegedStudioDocument, STUDIO_ORIGIN } from "@open-design/bridge-contract";
import { observeJobs, type JobEvidence } from "./job-evidence.js";
import { workspace } from "./desktop-jobs.js";
import { localChannel } from "./local-channel.js";
import { localCloud } from "./local-cloud.js";
import { localDevice, detachLocalPort, forgetLocal, reconcileLocal, type LocalPort } from "./local-agent.js";
import { localCapabilities } from "./local-capabilities.js";
import { studio } from "./project-route.js";
import type { DesktopShellRuntime } from "./main.js";

// Only a host-created editor may register. The signed policy ceiling, edge
// marker, live main-frame loader, Studio identity and partition must all agree.
export function attachLocalAgent(win: BrowserWindow, runtime: DesktopShellRuntime, ready: () => boolean): void {
  if (process.platform !== "darwin" || process.arch !== "arm64") return;
  if (!runtime.manifest.localAgentEnabled || runtime.policy.source !== "verified-envelopes" || runtime.getState().boot.safeModeActive) return;
  const view = win.webContents, profile = view.session;
  let generation = 0;
  let evidence: JobEvidence | undefined;
  let channel: ReturnType<typeof localChannel> | undefined;
  let port: LocalPort | undefined;
  let pending: AbortController | undefined;
  function clear() {
    generation++;
    pending?.abort();
    if (port) detachLocalPort(runtime, port);
    port = undefined;
    channel?.close();
    channel = undefined;
    evidence?.close();
    evidence = undefined;
  }
  function allowed(raw: string) {
    const url = URL.parse(raw);
    return !!url && !url.username && !url.password && url.origin === STUDIO_ORIGIN &&
      /^\/(?:agent(?:\/[a-zA-Z0-9_-]+)?\/?)?$/.test(url.pathname) &&
      isPrivilegedStudioDocument(url.origin, url.pathname, runtime.policy.privilegedDocuments);
  }
  function navigate(e: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
    if (!e.isMainFrame || (e.isSameDocument && allowed(e.url))) return;
    clear();
    const { session, boot, quit } = runtime.getState();
    const account = session.activeAccountId;
    if (e.isSameDocument || !account || session.phase !== "Active" || boot.safeModeActive ||
        quit.phase !== "Idle" || !allowed(e.url)) return;
    const ticket = generation, frameToken = randomUUID();
    const digest = runtime.policy.effectivePolicyDigest;
    const revoke = () => { if (generation === ticket) clear(); };
    const signal = (pending = new AbortController()).signal;

    async function admit(frame: object, header: string, proof: JobEvidence) {
      const valid = () => {
        if (!runtime.manifest.localAgentEnabled || ticket !== generation || win.isDestroyed() || view.isDestroyed() || view.mainFrame !== frame ||
            view.session !== profile || !allowed(view.getURL()) || runtime.policy.source !== "verified-envelopes" ||
            runtime.policy.effectivePolicyDigest !== digest) return false;
        const state = runtime.getState();
        return state.session.phase === "Active" && state.session.activeAccountId === account &&
          state.session.hydrationId === session.hydrationId && !state.boot.safeModeActive && state.quit.phase === "Idle" &&
          view.mainFrame.framesInSubtree.every(child => child === frame ||
            child.origin !== view.mainFrame.origin && !child.url.startsWith("about:"));
      };
      if (!account || !valid() || !await proof.owns()) return revoke();
      const id = await workspace(profile, e.url, account);
      const cookies = await profile.cookies.get({ url: studio, name: "om_session" });
      const cookie = cookies[0];
      if (!id || !valid() || cookies.length !== 1 || !cookie?.secure || !cookie.httpOnly ||
          !cookie.value || /[;\s]/.test(cookie.value)) return revoke();
      const cloud = localCloud(account, id, cookie.value, url => profile.resolveProxy(url));
      await cloud.verify(signal);
      if (!valid()) return revoke();
      const owner: LocalPort = {
        account, workspace: id, hydration: session.hydrationId, profile, cloud, valid, device: localDevice(runtime.dataRootDir),
        push(event) { if (valid()) channel?.push(event); },
      };
      port = owner;
      void reconcileLocal(runtime, owner, signal).catch(() => {
        if (!signal.aborted) console.warn("Local chat cleanup deferred");
      });
      const transport = localCapabilities(runtime, owner, signal);
      channel = localChannel(view, valid, async (name, rawInput) => {
        if (!valid() || !ready() || !await proof.owns() || !valid() || !ready()) throw Error("Document expired");
        const url = new URL(view.getURL());
        return transport.dispatch(name, {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken, docGeneration: ticket },
          origin: url.origin, pathname: url.pathname, edgePrivilegeHeader: header, isPrivilegedView: valid(),
          isMainFrame: frame === view.mainFrame, accountId: account, workspaceId: id,
          safeMode: runtime.getState().boot.safeModeActive, sessionPhase: runtime.getState().session.phase,
          monotonicNowMs: Math.round(performance.now()), rawInput,
        }, runtime.policy);
      }, revoke);
    }

    try {
      evidence = observeJobs(view, e.url, frameToken, response => {
        const marker = response.headers.find(([key]) => key.toLowerCase() === "x-od-desktop-privilege")?.[1];
        if (!evidence || ticket !== generation || marker !== "studio-v1" || response.sender !== view ||
            response.frame !== view.mainFrame || response.url !== e.url || !response.mainDocument) return revoke();
        void admit(response.frame, marker, evidence).catch(revoke);
      }, revoke);
    } catch { revoke(); }
  }
  function changed(_: unknown, cookie: Electron.Cookie, cause: string, removed: boolean) {
    if (cookie.name !== "om_session") return;
    const account = port?.account;
    clear();
    if (account && removed && cause === "explicit")
      void forgetLocal(runtime, account).catch(() => console.warn("Local account cleanup deferred"));
  }
  view.on("did-start-navigation", navigate);
  view.on("render-process-gone", clear);
  profile.cookies.on("changed", changed);
  win.once("closed", () => {
    clear();
    view.off("did-start-navigation", navigate);
    view.off("render-process-gone", clear);
    profile.cookies.off("changed", changed);
  });
}
