import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { healthFaults, type HealthFault, type WindowFact } from "@open-design/desktop-core";
import type { Command, Instance, Result } from "./journal.js";
import { sendEnvelope, type Destination } from "./sentry.js";
import { ingestHost, projectId } from "./destination.js";
import { shellVersion } from "./summary.js";

// The worker also accepts lifecycle and consent commands. Only diagnostic
// facts may enter that protocol through record(), even from untyped callers.
const facts = new Set<string>([...healthFaults, "shown", "loaded", "failed", "window-crash"]);

export interface HealthReports {
  readonly status: "loading" | "off" | "on" | "saving" | "uncertain";
  consent(allow: boolean): Promise<boolean>;
  record(fault: HealthFault | WindowFact | undefined): void;
  pause(paused: boolean): void;
  finish(clean: boolean): Promise<boolean>;
}

interface Host {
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
export function startReports(host: Host, destination?: Destination, send: typeof sendEnvelope = sendEnvelope): HealthReports | undefined {
  const { root, version, arch } = host;
  const channel = host.testBuild ? "test" : version.includes("-beta.") ? "beta" : undefined;
  if (!destination || !channel || host.product !== "opendesign-unified" || destination.product !== host.product ||
      destination.channel !== channel || destination.purpose !== "stability-v2" || !host.packaged || host.platform !== "darwin" || !shellVersion(version) ||
      (arch !== "x64" && arch !== "arm64") || destination.host !== ingestHost || destination.project !== projectId ||
      !/^[a-f0-9]{32}$/.test(destination.publicKey)) return;
  const receiver = Object.freeze({ ...destination });
  const target = createHash("sha256").update(JSON.stringify(receiver)).digest("hex");
  const instance: Instance = { root, channel, version, arch, chip: host.translated ? "arm64" : arch, target };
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
  function offline(): boolean {
    try { if (host.online()) return false; } catch { /* Network state unavailable. */ }
    active = undefined;
    timer = setTimeout(() => { timer = undefined; void pump(); }, 30_000).unref();
    return true;
  }
  async function pump(): Promise<void> {
    if (status !== "on" || active || timer || paused || finished || offline()) return;
    const current = active = new AbortController();
    const { signal } = current;
    const next = await run("next");
    if (signal.aborted) return;
    if (next === "failed") return fail();
    if (typeof next === "object" && "send" in next) {
      if (offline()) return;
      const reply = await send(receiver, next.send, signal).catch(() => ({ status: 0, retryAfterMs: 0 }));
      if (signal.aborted) return;
      const result = await run({ id: next.send.id, ...reply });
      if (signal.aborted) return;
      if (result === "failed") return fail();
      active = undefined;
      return pump();
    }
    active = undefined;
    if (typeof next === "object") {
      timer = setTimeout(() => { timer = undefined; void pump(); }, Math.min(next.wait, 86_400_000)).unref();
    }
  }
  void run("open").then(result => {
    if (result === "failed") return fail();
    status = result === "on" ? "on" : "off";
    void pump();
  });
  return {
    get status() { return status; },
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
        else void pump();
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
