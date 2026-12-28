import type { WebContents } from "electron";
import { mediaObservation } from "@open-design/desktop-adapters";
import {
  earlyJobResponseMs, jobProofReady, recentJobResponses, reduceJobProof, type JobProof, type JobResponseRef,
} from "@open-design/desktop-core";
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
  interface Slot {
    proof?: JobProof;
    reading: Set<number>;
    settle?: () => void;
  }
  const tracked = new Map<string, Slot>();
  const requests = new Map<string, { kind: "document" | "query" | "result"; order: number }>();
  let order = 0;
  let recent: readonly JobResponseRef[] = [];
  let expiry: NodeJS.Timeout | undefined;
  let waiting: Promise<void> | undefined;
  const inspected = new WeakMap<JobResponseRef, Set<string>>();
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
  // Keep Chromium request IDs only. No response body is fetched before an
  // authorized active report, or retained for another registration.
  function prune() {
    clearTimeout(expiry);
    const now = performance.now();
    recent = recentJobResponses(recent, now);
    if (recent[0]) expiry = setTimeout(prune, Math.ceil(recent[0].at + earlyJobResponseMs - now));
  }
  function* outstanding(slot: Slot) {
    yield* slot.reading;
    for (const request of requests.values()) if (request.kind !== "document") yield request.order;
  }
  async function read(ref: JobResponseRef, targets: [string, Slot][]) {
    try {
      // A body evicted by Chromium supplies no confirmation.
      const response = await client.sendCommand("Network.getResponseBody", { requestId: ref.requestId }).catch(() => {
        recent = recent.filter(item => item !== ref);
        return null;
      });
      if (!response) return;
      const { body, base64Encoded } = response;
      if (closed || base64Encoded || typeof body !== "string" || body.length > 1_048_576) return;
      const payload = parseJobObject(body);
      if (!payload) return;
      for (const [id, slot] of targets) {
        if (tracked.get(id) !== slot) continue;
        const observation = mediaObservation(payload, id);
        if (observation) slot.proof = reduceJobProof(slot.proof, ref, observation);
      }
    } finally {
      for (const [, slot] of targets) {
        slot.reading.delete(ref.order);
        if (jobProofReady(slot.proof, outstanding(slot))) slot.settle?.();
      }
    }
  }
  function collect() {
    if (closed || !tracked.size || !recent.length) return;
    const handoff = rechecking?.();
    if (handoff) {
      if (waiting === handoff) return;
      waiting = handoff;
      void handoff.then(() => {
        if (waiting !== handoff) return;
        waiting = undefined;
        collect();
      }, revoke);
      return;
    }
    prune();
    for (const ref of recent) {
      const seen = inspected.get(ref)!;
      const targets = [...tracked].filter(([id]) => !seen.has(id));
      if (!targets.length) continue;
      for (const [id, slot] of targets) {
        seen.add(id);
        slot.reading.add(ref.order);
      }
      void read(ref, targets).catch(revoke);
    }
  }
  function discard() {
    clearTimeout(expiry);
    waiting = undefined;
    recent = [];
    requests.clear();
    for (const slot of tracked.values()) slot.settle?.();
    tracked.clear();
  }
  function event(_: Electron.Event, name: string, data: Traffic, child: string) {
    if (closed || child || !name.startsWith("Network.")) return;
    const { requestId: id, response: r } = data;
    if (name === "Network.requestWillBeSent") {
      requests.delete(id);
      if (data.redirectResponse || requests.size >= 32) return;
      if (!committed && data.type === "Document" && data.request?.method === "GET" && data.request.url === url)
        requests.set(id, { kind: "document", order: 0 });
      if (committed && observing && page?.frameId === data.frameId && page.loaderId === data.loaderId &&
          data.type === "Fetch" && statusRequest(data.request, api)) requests.set(id, { kind: "query", order: ++order });
      return;
    }
    const request = requests.get(id);
    if (name === "Network.responseReceived" && r && committed && page?.frameId === data.frameId &&
        page.loaderId === data.loaderId && r.url === api && [401, 403].includes(r.status)) return revoke();
    if (!request) return;
    if (name === "Network.loadingFinished" || name === "Network.loadingFailed" ||
        name === "Network.requestServedFromCache") {
      requests.delete(id);
      if (request.kind === "result" && name === "Network.loadingFinished") {
        const ref = { requestId: id, order: request.order, at: performance.now() };
        inspected.set(ref, new Set());
        recent = [...recent, ref];
        prune();
        collect();
      }
      return;
    }
    if (name !== "Network.responseReceived" || !r) return;
    requests.delete(id);
    if (!networkReply(r)) return;
    if (request.kind === "document" && data.type === "Document" && r.url === url && r.mimeType === "text/html" &&
        data.loaderId === id && !committed) {
      page = { id, loaderId: data.loaderId, frameId: data.frameId, headers: Object.entries(r.headers)
        .filter(([key]) => /^(content-type|x-od-desktop-privilege)$/i.test(key)) };
      verify();
    }
    if (request.kind === "query" && data.type === "Fetch" && page?.frameId === data.frameId &&
        page.loaderId === data.loaderId && r.url === api && r.mimeType === "application/json") requests.set(id, { kind: "result", order: request.order });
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
      discard();
      if (committed && !view.isDestroyed() && client.isAttached()) void client.sendCommand("Network.disable").catch(revoke);
    },
    track(id) {
      if (closed || tracked.has(id)) return;
      tracked.set(id, { reading: new Set() });
      collect();
    },
    forget(id) {
      tracked.get(id)?.settle?.();
      tracked.delete(id);
    },
    async confirm(input) {
      const slot = tracked.get(input.jobId);
      if (closed || !slot || slot.settle) return false;
      // The page may receive JSON before loadingFinished. Wait for outstanding
      // reads so an older body cannot win merely by resolving first.
      if (!jobProofReady(slot.proof, outstanding(slot))) await new Promise<void>(resolve => {
        // A same-revision contradiction needs a fresh poll. Allow Studio's
        // 2.5 s history interval while staying inside the bridge ACK window.
        let timeout = setTimeout(() => {
          if (slot.proof?.conflict) timeout = setTimeout(resolve, 2500);
          else resolve();
        }, 1000);
        slot.settle = () => { clearTimeout(timeout); resolve(); };
      });
      if (closed || tracked.get(input.jobId) !== slot) return false;
      tracked.delete(input.jobId);
      const proof = slot.proof;
      return jobProofReady(proof, outstanding(slot)) && proof.state === input.state && performance.now() - proof.at < 30_000;
    },
    close() {
      closed = true;
      clearTimeout(deadline);
      discard();
      view.off("did-navigate", verify);
      client.off("detach", revoke);
      client.off("message", event);
      if (!view.isDestroyed() && client.isAttached()) client.detach();
    },
  };
}
