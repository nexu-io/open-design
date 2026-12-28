/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import type { JobReport, JobSignal } from "@open-design/bridge-contract";
import { jobReportRetryable } from "@open-design/desktop-core";
import type { WebContents } from "electron";
import { parseJobObject } from "./job-json.js";
import type { DocumentPort } from "./job-reports.js";

// These two functions run in Chromium, with no Node or native objects. Only
// the isolated world can answer the host's pending read, once per report.
function receiver(generation: string, channel: string) {
  if (window !== window.top || !navigator.serviceWorker || navigator.serviceWorker.controller) return false;
  const queue: string[] = [];
  const jobs: string[] = [];
  let reading: string | null = null;
  let pending: ((value: string | null) => void) | undefined;
  function receive(event: MessageEvent) {
    if (event.source !== window || event.origin !== location.origin || typeof event.data !== "string" ||
      event.data.length > 2048 || !event.data.startsWith(channel) || queue.length >= 16) return;
    const value = event.data.slice(channel.length);
    if (!pending) return void queue.push(value);
    const resolve = pending;
    pending = undefined;
    resolve(value);
  }
  function close() {
    window.removeEventListener("message", receive);
    navigator.serviceWorker.removeEventListener("controllerchange", close);
    window.removeEventListener("pagehide", close);
    window.postMessage({ type: "od-jobs-v1-closed", channel }, location.origin);
    pending?.(null);
    Reflect.deleteProperty(window, generation);
  }
  window.addEventListener("message", receive);
  window.addEventListener("pagehide", close);
  navigator.serviceWorker.addEventListener("controllerchange", close);
  Object.defineProperty(window, generation, { configurable: true, value: {
    close,
    async read() {
      reading = null;
      reading = queue.shift() ?? await new Promise<string | null>(resolve => { pending = resolve; });
      return reading;
    },
    ack(id: number, ok: boolean, retryable: boolean, slot: number) {
      // Read the ID from the page's own accepted report. Only the numeric
      // slot crosses back into this world in executable code.
      if (ok && slot >= 0 && reading) jobs[slot] = JSON.parse(reading).input.jobId;
      reading = null;
      window.postMessage({ type: "od-jobs-v1-ack", channel, id, ok, retryable }, location.origin);
    },
    reveal(slot: number) {
      const jobId = jobs[slot];
      if (!jobId) return;
      // Match only a unique anchor in this receiver's document. Never invoke
      // page actions, pass a selector from the page or navigate to a job URL.
      let target: HTMLElement | undefined;
      for (const element of Array.from(document.querySelectorAll("[data-od-job-id]"))) {
        if (element.getAttribute("data-od-job-id") !== jobId) continue;
        if (target || !(element instanceof HTMLElement)) return;
        target = element;
      }
      target?.focus({ preventScroll: true });
    },
    signal(name: JobSignal) {
      const target: EventTarget = window;
      target.dispatchEvent(new Event(name));
    },
  } });
  return true;
}

function install(channel: string) {
  if (window !== window.top) return false;
  const waiting = new Map<number, (ok: boolean, retryable?: boolean) => void>();
  let next = 0, closed = false;
  function reply(event: MessageEvent) {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== channel) return;
    if (event.data?.type === "od-jobs-v1-ack")
      waiting.get(event.data.id)?.(event.data.ok === true, event.data.retryable === true);
    if (event.data?.type === "od-jobs-v1-closed") {
      closed = true;
      if (Reflect.get(window, "odJobsV1") === bridge) Reflect.deleteProperty(window, "odJobsV1");
      for (const settle of waiting.values()) settle(false);
      window.removeEventListener("message", reply);
    }
  }
  window.addEventListener("message", reply);
  const bridge = Object.freeze({
    async report(input: unknown) {
      if (closed || waiting.size >= 16) return { ok: false };
      const id = ++next;
      let text: string;
      try {
        text = channel + JSON.stringify({ id, input });
      } catch {
        return { ok: false, error: { retryable: false } };
      }
      if (text.length > 2048) return { ok: false, error: { retryable: false } };
      let retryable: boolean | undefined;
      const ok = await new Promise<boolean>(resolve => {
        const timeout = setTimeout(() => { waiting.delete(id); resolve(false); }, 5000);
        waiting.set(id, (value, retry) => {
          clearTimeout(timeout);
          waiting.delete(id);
          retryable = retry;
          resolve(value);
        });
        window.postMessage(text, location.origin);
      });
      if (ok) return { ok, data: null };
      return retryable === undefined ? { ok } : { ok, error: { retryable } };
    },
  });
  Object.defineProperty(window, "odJobsV1", { configurable: true, value: bridge });
  return true;
}

export function attachJobChannel(view: WebContents, port: DocumentPort, revoke: () => void): {
  retains(destination: string): boolean; reconcile(): void; reveal(jobId: string): void; close(): void;
} {
  // The port admits at most 512 distinct jobs. A notification always
  // follows a previously accepted active sample on this same port.
  const slots = new Map<string, number>();
  const frame = view.mainFrame;
  const key = JSON.stringify(port.generation);
  const channel = JSON.stringify("od-jobs-v1:" + randomUUID() + ":");
  const isolated = (code: string) => view.executeJavaScriptInIsolatedWorld(999, [{ code }]);
  let closed = false;
  function signal(name: JobSignal) {
    return isolated('window[' + key + ']?.signal(' + JSON.stringify(name) + ')');
  }
  async function run() {
    if (!await isolated('(' + receiver.toString() + ')(' + key + ',' + channel + ')') || closed || !port.valid()) return;
    if (!await frame.executeJavaScript('(' + install.toString() + ')(' + channel + ')')) return;
    if (closed || !port.valid()) return;
    await signal("od-jobs-v1-ready");
    while (!closed && port.valid()) {
      const raw: unknown = await isolated('window[' + key + ']?.read()');
      if (closed || typeof raw !== "string" || raw.length > 2048) return;
      const envelope = parseJobObject(raw);
      if (!envelope || !Number.isSafeInteger(envelope.id)) continue;
      const { id, input } = envelope;
      const result = await port.invoke(view, frame, port.generation, input);
      if (closed) return;
      // Expose only retryability. Never forward incident IDs or host error details.
      const retryable = !result.ok && jobReportRetryable(result.error);
      let slot = -1;
      if (result.ok) {
        const { jobId } = input as JobReport;
        if (!slots.has(jobId)) {
          slot = slots.size;
          slots.set(jobId, slot);
        }
      }
      await isolated('window[' + key + ']?.ack(' + id + ',' + result.ok + ',' + retryable + ',' + slot + ')');
    }
  }
  const stop = () => { if (!closed) revoke(); };
  void run().then(stop, stop);
  return {
    retains: destination => !closed && port.valid(destination),
    close() {
      closed = true;
      if (!view.isDestroyed()) void isolated('window[' + key + ']?.close()').catch(stop);
    },
    reveal(jobId) {
      const slot = slots.get(jobId);
      if (slot !== undefined && !closed && port.valid()) {
        // fail-open: a vanished DOM target leaves the original window focused.
        void isolated('window[' + key + ']?.reveal(' + slot + ')').catch(() => {});
      }
    },
    reconcile() {
      if (!closed && port.valid()) void signal("od-jobs-v1-reconcile").catch(stop);
    },
  };
}
