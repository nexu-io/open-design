import { navigation, type Navigation, transfer, type UploadHost, type UploadTarget } from "./upload.js";
import { createHash, createPublicKey } from "node:crypto";
import { Worker } from "node:worker_threads";
import { healthFaults, type HealthFault, type WindowFact } from "@open-design/desktop-core";
import type { Command, Instance, Result } from "./journal.js";
import { sendEnvelope, type Destination } from "./sentry.js";
import { ingestHost, projectId } from "./destination.js";
import { shellVersion } from "./summary.js";

// The worker also accepts lifecycle and consent commands. Only diagnostic
// facts may enter that protocol through record(), even from untyped callers.
const facts = new Set<string>([...navigation, ...healthFaults, "shown", "loaded", "failed", "window-crash"]);

export interface HealthReports {
  readonly status: "loading" | "off" | "on" | "saving" | "uncertain";
  upload(): Promise<string | undefined>;
  consent(allow: boolean): Promise<boolean>;
  record(fault: HealthFault | WindowFact | Navigation | undefined): void;
  pause(paused: boolean): void;
  finish(clean: boolean): Promise<boolean>;
}

interface Host {
  uploads?: UploadHost;
  disabled?: boolean;
  product: string;
  testBuild: boolean;
  online(): boolean;
  root: string;
  packaged: boolean;
  version: string;
  translated: boolean;
  platform: string;
  arch: string;
}

// The shell supplies host facts only. Destination and transport stay private
// to the adapter; there is no runtime URL, environment override or IPC input.
export function startReports(host: Host, destination?: Destination, send: typeof sendEnvelope = sendEnvelope,
  support?: UploadTarget): HealthReports | undefined {
  const { root, version, arch, platform, uploads } = host;
  if (host.disabled || !host.packaged || !shellVersion(version) ||
      host.product !== "opendesign-unified" || (arch !== "x64" && arch !== "arm64") ||
      (platform !== "win32" && platform !== "darwin")) return;
  const channel = host.testBuild ? "test" : version.includes("-beta.") ? "beta" : "stable";
  const receiver = destination && Object.freeze({ ...destination });
  if (receiver && (receiver.product !== host.product || receiver.channel !== channel || receiver.purpose !== "stability-v2" ||
      receiver.host !== ingestHost || receiver.project !== projectId || !/^[a-f0-9]{32}$/.test(receiver.publicKey))) return;
  let pinned;
  if (support) {
    // Until the service is approved only the loopback fixture is admissible.
    if (!uploads || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(support.origin)) return;
    try {
      const key = createPublicKey(support.publicKey);
      if (key.asymmetricKeyType !== "ed25519" || new URL(support.origin).origin !== support.origin) return;
      pinned = { key, target: Object.freeze({ ...support }), host: uploads };
    } catch { console.warn("Invalid diagnostics target"); return; }
  } else if (!receiver || channel === "stable" || platform !== "darwin") return;
  const endpoint = pinned;
  const target = createHash("sha256").update(JSON.stringify(support ? { receiver, support, channel, platform } : receiver)).digest("hex");
  const instance: Instance = { root, channel, version, arch, chip: host.translated ? "arm64" : arch, target,
    ...(support && { diagnostics: { platform, sentry: !!receiver } }) };
  let worker: Worker;
  try { worker = new Worker(new URL("./journal-worker.js", import.meta.url), { workerData: instance }); }
  catch { return; }

  let status: HealthReports["status"] = "loading";
  let paused = false;
  let finished: Promise<boolean> | undefined;
  let dead = false;
  let active: AbortController | undefined;
  let timer: NodeJS.Timeout | undefined;
  const pending: ((result: Result) => void)[] = [];
  function cancel(): void {
    clearTimeout(timer);
    timer = undefined;
    active?.abort();
    active = undefined;
  }
  function unavailable(): void {
    dead = true;
    cancel();
    if (!finished) status = "uncertain";
    for (const done of pending.splice(0)) done("failed");
  }
  worker.on("error", unavailable).on("exit", unavailable);
  worker.on("message", (result: Result) => pending.shift()?.(result));
  worker.unref();

  function run(command: Command): Promise<Result> {
    if (dead) return Promise.resolve("failed");
    return new Promise(resolve => {
      pending.push(resolve);
      try { worker.postMessage(command); } catch { unavailable(); }
    });
  }
  function fail(): void {
    cancel();
    status = "uncertain";
  }
  function online(): boolean {
    try { return host.online(); } catch { /* Network status unavailable. */ }
    return false;
  }
  function wake(delay = 0): void {
    clearTimeout(timer);
    timer = undefined;
    if (finished || paused || status !== "on") return;
    if (!delay) void pump();
    else timer = setTimeout(() => { timer = undefined; void pump(); }, Math.min(delay, 86_400_000)).unref();
  }
  async function pump(): Promise<void> {
    if (status !== "on" || active || timer || paused || finished) return;
    if (!online()) {
      if (endpoint) void run({ op: "offline" }).then(result => { if (result === "failed" && status === "on") fail(); });
      return wake(30_000);
    }
    const current = active = new AbortController();
    const { signal } = current;
    const next = await run("next");
    if (signal.aborted) return;
    if (next === "failed") return fail();
    if (typeof next !== "object" || "wait" in next || "incidentId" in next) {
      active = undefined;
      if (typeof next === "object" && "wait" in next) wake(next.wait);
      return;
    }
    if (!online()) {
      active = undefined;
      return wake(30_000);
    }
    const failed = { status: 0, retryAfterMs: 0 };
    let result: Result;
    if ("send" in next && receiver) {
      const reply = await send(receiver, next.send, signal).catch(() => failed);
      if (signal.aborted) return;
      result = await run({ id: next.send.id, ...reply });
    } else if (endpoint && !("send" in next)) {
      const { target, host: ui, key } = endpoint;
      const reply = await transfer(target, ui, key, next, signal).catch(() => ({
        ack: { op: "ack" as const, id: "poll" in next ? next.poll : next.upload.uploadId, ...failed }, request: undefined,
      }));
      if (signal.aborted) return;
      result = await run(reply.ack);
      const request = reply.request;
      if (request && !signal.aborted && result === "on") {
        result = await run({ op: "prompt", pull: request });
        if (result === "prompt" && !signal.aborted) {
          const timeout = AbortSignal.timeout(Math.max(1, request.expires - Date.now()));
          const prompt = AbortSignal.any([signal, timeout]);
          const choice = await ui.ask(prompt).catch(() => "ignore" as const);
          if (signal.aborted) return;
          result = await run({ op: "decision", requestId: request.requestId,
            decision: prompt.aborted ? "ignore" : choice, online: online() });
        }
      }
    } else return fail();
    if (signal.aborted) return;
    if (result === "failed") { fail(); return; }
    active = undefined;
    return pump();
  }
  void run("open").then(async result => {
    if (endpoint && (result === "notice" || result === "notice-off")) {
      const off = result === "notice-off";
      const allow = await endpoint.host.notice(off).catch(() => { console.warn("Diagnostics notice unavailable"); return false; });
      if (finished || dead) return;
      result = await run(allow && !off ? "allow" : "revoke");
    }
    if (result === "failed" || result === "partial") return fail();
    status = result === "on" ? "on" : "off";
    void pump();
  });
  return {
    get status() { return status; },
    async upload() {
      if (!endpoint || status !== "on" || paused || finished) return;
      const result = await run({ op: "manual", online: online() });
      if (result === "failed") { fail(); return; }
      if (typeof result === "object" && "incidentId" in result && status === "on") {
        wake();
        return result.incidentId;
      }
    },
    async consent(allow) {
      if (finished || status === "loading" || status === "saving" || (allow && status !== "off")) return false;
      cancel();
      status = "saving";
      const result = await run(allow ? "allow" : "revoke");
      if (result === "failed" || result === "partial") { fail(); return false; }
      status = allow ? "on" : "off";
      void pump();
      return true;
    },
    record(fault) {
      if (!fault || !facts.has(fault) || (status !== "on" && status !== "loading") || finished) return;
      // Bound memory while the disk is busy. Consent and quit bypass this limit.
      if (pending.length >= 20 && fault.includes(".") && !fault.startsWith("main.")) return;
      void run(fault).then(result => {
        if (status !== "on") return;
        if (result === "failed") fail();
        else if (receiver) wake();
      });
    },
    pause(value) {
      paused = value;
      if (paused) cancel();
      else void pump();
    },
    finish(clean) {
      if (finished) return finished;
      // The worker is unreferenced. Keep the host alive only until the
      // journal acknowledges this FIFO command or the shutdown budget ends.
      finished = new Promise<boolean>(resolve => {
        const timeout = setTimeout(() => resolve(false), 450);
        void run(clean ? "exit" : "interrupted").then(result => {
          clearTimeout(timeout);
          resolve(result === "on" || result === "off");
        });
      });
      cancel();
      return finished;
    },
  };
}
