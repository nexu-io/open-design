import type { WebContents } from "electron";
import { mediaOutcome } from "@open-design/desktop-adapters";
import type { JobReport } from "@open-design/bridge-contract";
import { jobObject, parseJobObject } from "./job-json.js";
import type { ResponseEvidence } from "./job-reports.js";

// Electron webRequest lacks both the committed loader ID and service worker
// provenance. Listen only during a candidate navigation and its live document.
// No remote debug port, interception, request replay or renderer commands.
interface Reply {
  url: string;
  status: number;
  mimeType: string;
  securityState: string;
  remoteIPAddress?: string;
  fromDiskCache?: boolean;
  fromServiceWorker?: boolean;
  fromPrefetchCache?: boolean;
  headers: Record<string, string>;
}
interface Traffic {
  requestId: string;
  loaderId: string;
  frameId: string;
  type: string;
  request?: { method: string; url: string; postData?: string };
  redirectResponse?: unknown;
  response?: Reply;
}

export function studioBase(page: string): URL {
  return new URL(page.startsWith("https://open-design.ai/studio/") ? "/studio/" : "/", page);
}

export function networkReply(r: Reply): boolean {
  return r.securityState === "secure" && !!r.remoteIPAddress && r.status === 200 &&
    r.fromDiskCache === false && r.fromServiceWorker === false && !r.fromPrefetchCache;
}

function statusRequest(request: Traffic["request"], url: string): boolean {
  if (!request || request.method !== "POST" || request.url !== url ||
      !request.postData || request.postData.length > 4096) return false;
  const body = parseJobObject(request.postData);
  return body?.name === "openmotion_assets_use" && body.channel === "gui" &&
    jobObject(body.arguments) && (body.arguments.action === "jobs" || body.arguments.action === "status");
}

export interface JobEvidence {
  owns(): Promise<boolean>;
  reset(): void;
  track(jobId: string): void;
  forget(jobId: string): void;
  confirm(input: JobReport): Promise<boolean>;
  close(): void;
}

export function observeJobs(view: WebContents, url: string, partition: string,
  admit: (response: ResponseEvidence) => void, revoke: () => void,
  rechecking?: () => Promise<void> | undefined): JobEvidence {
  const client = view.debugger;
  const api = new URL("motion-api/phase1/call", studioBase(url)).href;
  const tracked = new Map<string, { state: string; at: number } | undefined>();
  const requests = new Map<string, "document" | "query" | "result" | "held">();
  const pending = new Map<string, () => void>();
  let page: { frameId: string; loaderId: string; id: string; headers: [string, string][] } | undefined;
  let committed = false, closed = false, observing = false;
  async function check() {
    const match = page;
    if (!match || committed || closed || view.isDestroyed()) return;
    const { frameTree } = await client.sendCommand("Page.getFrameTree");
    const frame = frameTree.frame;
    if (closed || committed || match !== page || frame.id !== match.frameId ||
        frame.loaderId !== match.loaderId || frame.unreachableUrl) return;
    if (match.headers.filter(([key]) => key.toLowerCase() === "x-od-desktop-privilege").length !== 1 ||
        !match.headers.some(([key, value]) => key.toLowerCase() === "x-od-desktop-privilege" && value === "studio-v1"))
      return revoke();
    committed = true;
    clearTimeout(deadline);
    // A marked home document can live for hours before the user opens a
    // generation route. Retain only the verified frame/loader identity.
    void client.sendCommand("Network.disable").catch(revoke);
    admit({
      requestId: match.id, sender: view, frame: view.mainFrame, partition, url,
      status: 200, mainDocument: true, fromCache: false, serviceWorkerControlled: false,
      trustedNetwork: true, headers: match.headers,
    });
  }
  function verify() { void check().catch(revoke); }
  let epoch = 0;
  async function read(requestId: string) {
    const ticket = epoch;
    // The first status can arrive while QUEUED is waiting for auth/me. Hold
    // only its request ID inside the existing limit until the port can track it.
    const handoff = rechecking?.();
    if (handoff) {
      requests.set(requestId, "held");
      await handoff;
      await Promise.resolve(); // Let reports awaiting the same check register first.
      if (closed || epoch !== ticket || requests.get(requestId) !== "held") return;
      requests.delete(requestId);
    }
    if (!tracked.size || rechecking?.()) return;
    const { body, base64Encoded } = await client.sendCommand("Network.getResponseBody", { requestId });
    if (closed || epoch !== ticket || base64Encoded || typeof body !== "string" || body.length > 1_048_576) return;
    const payload = parseJobObject(body);
    if (!payload) return;
    for (const id of tracked.keys()) {
      const state = mediaOutcome(payload, id);
      if (state === undefined) continue;
      tracked.set(id, state === null ? undefined : { state, at: performance.now() });
      if (state !== null) pending.get(id)?.();
    }
  }
  function event(_: Electron.Event, name: string, data: Traffic, child: string) {
    if (closed || child || !name.startsWith("Network.")) return;
    const { requestId: id, response: r } = data;
    if (name === "Network.requestWillBeSent") {
      requests.delete(id);
      if (data.redirectResponse || requests.size >= 32) return;
      if (!committed && data.type === "Document" && data.request?.method === "GET" && data.request.url === url)
        requests.set(id, "document");
      if (committed && (tracked.size || rechecking?.()) && page?.frameId === data.frameId && page.loaderId === data.loaderId &&
          data.type === "Fetch" && statusRequest(data.request, api)) requests.set(id, "query");
      return;
    }
    const kind = requests.get(id);
    if (name === "Network.responseReceived" && r && committed && page?.frameId === data.frameId &&
        page.loaderId === data.loaderId && r.url === api && [401, 403].includes(r.status)) return revoke();
    if (!kind) return;
    if (name === "Network.loadingFinished" || name === "Network.loadingFailed" ||
        name === "Network.requestServedFromCache") {
      requests.delete(id);
      if (kind === "result" && name === "Network.loadingFinished") void read(id).catch(() => {
        // Missing or evicted response bodies cannot confirm completion.
        for (const settle of pending.values()) settle();
      });
      return;
    }
    if (name !== "Network.responseReceived" || !r) return;
    requests.delete(id);
    if (!networkReply(r)) return;
    if (kind === "document" && data.type === "Document" && r.url === url && r.mimeType === "text/html" &&
        data.loaderId === id && !committed) {
      page = { id, loaderId: data.loaderId, frameId: data.frameId, headers: Object.entries(r.headers)
        .filter(([key]) => /^(content-type|x-od-desktop-privilege)$/i.test(key)) };
      verify();
    }
    if (kind === "query" && data.type === "Fetch" && page?.frameId === data.frameId &&
        page.loaderId === data.loaderId && r.url === api && r.mimeType === "application/json") requests.set(id, "result");
  }

  client.attach();
  const deadline = setTimeout(revoke, 15_000);
  client.on("message", event);
  client.on("detach", revoke);
  view.on("did-navigate", verify);
  function enable() {
    return client.sendCommand("Network.enable", {
      maxTotalBufferSize: 2_097_152, maxResourceBufferSize: 1_048_576, maxPostDataSize: 4096,
    });
  }
  void enable().catch(revoke);
  return {
    async owns() {
      if (!committed || closed || !page) return false;
      const ticket = epoch;
      const { frameTree } = await client.sendCommand("Page.getFrameTree");
      if (closed || ticket !== epoch || frameTree.frame.id !== page.frameId ||
          frameTree.frame.loaderId !== page.loaderId) return false;
      // Rechecking an in-page move must not reset in-flight network evidence.
      if (!observing) await enable();
      if (closed || ticket !== epoch) return false;
      observing = true;
      return true;
    },
    reset() {
      epoch++;
      observing = false;
      if (committed) {
        requests.clear();
        if (!view.isDestroyed() && client.isAttached()) void client.sendCommand("Network.disable").catch(revoke);
      }
      for (const settle of pending.values()) settle();
      pending.clear();
      tracked.clear();
    },
    track(id) {
      if (!tracked.has(id)) tracked.set(id, undefined);
    },
    forget(id) { tracked.delete(id); },
    async confirm(input) {
      if (closed || !tracked.has(input.jobId)) return false;
      // The page can receive its JSON before loadingFinished / getResponseBody.
      if (!tracked.get(input.jobId)) await new Promise<void>(resolve => {
        const timeout = setTimeout(resolve, 1000);
        pending.set(input.jobId, () => { clearTimeout(timeout); resolve(); });
      });
      pending.delete(input.jobId);
      const outcome = tracked.get(input.jobId);
      tracked.delete(input.jobId);
      return !closed && outcome?.state === input.state && performance.now() - outcome.at < 30_000;
    },
    close() {
      closed = true;
      clearTimeout(deadline);
      for (const settle of pending.values()) settle();
      tracked.clear();
      view.off("did-navigate", verify);
      client.off("detach", revoke);
      client.off("message", event);
      if (!view.isDestroyed() && client.isAttached()) client.detach();
    },
  };
}
