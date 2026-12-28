import { codeFrames, hasCodeLocation } from "./frames.js";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { updateFacts, type UpdateFact, healthFaults, type HealthFault, type WindowFact } from "@open-design/desktop-core";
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
  record(fault: HealthFault | WindowFact | undefined, error?: unknown): void;
  update(fact: UpdateFact, version: string): void;
  pause(paused: boolean): void;
  finish(clean: boolean): Promise<boolean>;
}

interface Host {
  product: string;
  testBuild: boolean;
  online(): boolean | undefined;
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
  const { root, version, arch, platform } = host;
  const channel = host.testBuild ? "test" : version.includes("-beta.") ? "beta" : undefined;
  if (!destination || !channel || host.product !== "opendesign-unified" || destination.product !== host.product ||
      destination.channel !== channel || destination.purpose !== "stability-v2" || !host.packaged || !shellVersion(version) ||
      (platform !== "darwin" && !(platform === "win32" && arch === "x64" && !host.translated)) ||
      (arch !== "x64" && arch !== "arm64") || destination.host !== ingestHost || destination.project !== projectId ||
      !/^[a-f0-9]{32}$/.test(destination.publicKey)) return;
  const receiver = Object.freeze({ ...destination });
  const target = createHash("sha256").update(JSON.stringify(receiver)).digest("hex");
  const instance: Instance = { root, channel, platform, version, arch, hourlyLimit: receiver.hourlyLimit, chip: host.translated ? "arm64" : arch, target };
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
  function connected(): boolean | undefined {
    try { return host.online(); } catch { return false; }
  }
  function discard(): void {
    void run("offline").then(result => { if (result === "failed") fail(); });
  }
  function offline(): boolean {
    const online = connected();
    if (online) return false;
    active = undefined;
    // Before Electron is ready connectivity is unknown. Leave the journal
    // alone until the first real network observation.
    if (online === false && receiver.discardOffline) {
      discard();
      return true;
    }
    timer = setTimeout(() => { timer = undefined; void pump(); }, online === undefined ? 250 : 30_000).unref();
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
      const result = await run(receiver.discardOffline && reply.status === 0 ? "offline" : { id: next.send.id, ...reply });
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
  function submit(command: Command): void {
    if ((status !== "on" && status !== "loading") || finished) return;
    if (receiver.discardOffline && connected() === false) return discard();
    void run(command).then(result => {
      if (status !== "on") return;
      if (result === "failed") fail();
      else void pump();
    });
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
    record(fault, error) {
      if (!fault || !facts.has(fault) || finished || (status !== "on" && status !== "loading")) return;
      // Bound memory while the disk is busy. Consent and quit bypass this limit.
      if (pending.length >= 20 && fault.includes(".") && !fault.startsWith("main.")) return;
      if (receiver.codeFrames && hasCodeLocation(fault)) {
        const frames = codeFrames(error);
        if (frames.length) return submit({ fault: fault as HealthFault, frames });
      }
      submit(fault);
    },
    update(fact, version) {
      if (!updateFacts.includes(fact) || !shellVersion(version) || version === host.version) return;
      submit({ update: fact, version });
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
        if (receiver.discardOffline && connected() === false) discard();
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
