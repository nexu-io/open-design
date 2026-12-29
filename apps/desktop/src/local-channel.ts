/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import { parseJobObject } from "./job-json.js";
import type { InvokeResponse } from "./ipc-transport.js";
import type { LocalEvent } from "./local-cloud.js";

// Like job-channel, use a document-scoped isolated world. No native handles
// or general IPC are exported to the website.
function receive(key: string) {
  if (window !== top || !navigator.serviceWorker || navigator.serviceWorker.controller) return false;
  // Consume one recent trusted action for a send. This limits
  // unattended calls but does not authenticate the page's displayed prompt.
  let lastAction = -Infinity;
  function action(event: Event) {
    if (!event.isTrusted || !document.hasFocus() || document.hidden) return;
    if (event instanceof KeyboardEvent && (event.repeat || !["Enter", " "].includes(event.key))) return;
    lastAction = performance.now();
  }
  function consume() {
    const elapsed = performance.now() - lastAction;
    lastAction = -Infinity;
    return document.hasFocus() && !document.hidden && elapsed >= 0 && elapsed < 2000;
  }
  const queue: string[] = [];
  let pending: ((value: string | null) => void) | undefined;
  function message(event: MessageEvent) {
    if (event.source !== window || event.origin !== location.origin || typeof event.data !== "string" ||
        event.data.length > 131072 || !event.data.startsWith(key) || queue.length >= 8) return;
    const value = event.data.slice(key.length);
    if (pending) {
      const resolve = pending;
      pending = undefined;
      resolve(value);
    } else queue.push(value);
  }
  function send(value: object) { window.postMessage({ key, ...value }, location.origin); }
  function close() {
    window.removeEventListener("message", message);
    window.removeEventListener("click", action, true);
    window.removeEventListener("keydown", action, true);
    navigator.serviceWorker.removeEventListener("controllerchange", close);
    window.removeEventListener("pagehide", close);
    Reflect.deleteProperty(window, key);
    send({ closed: true });
    pending?.(null);
  }
  window.addEventListener("click", action, true);
  window.addEventListener("keydown", action, true);
  window.addEventListener("message", message);
  window.addEventListener("pagehide", close);
  navigator.serviceWorker.addEventListener("controllerchange", close);
  Object.defineProperty(window, key, { configurable: true, value: {
    close, send, consume, read: () => queue.shift() ?? new Promise(resolve => { pending = resolve; }),
  } });
  return true;
}

function install(key: string) {
  if (window !== top) return false;
  let next = 0, closed = false;
  const waiting = new Map<number, (reply: unknown) => void>();
  const subscribers = new Set<(event: LocalEvent) => void>();
  const bridge = Object.freeze({
    subscribe(listener: (event: LocalEvent) => void) {
      if (!closed && subscribers.size < 16) subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    async invoke(name: string, input: unknown = {}) {
      if (closed || waiting.size >= 8) return { ok: false };
      const id = ++next;
      const text = key + JSON.stringify({ id, name, input });
      if (text.length > 131072) return { ok: false };
      return new Promise(resolve => {
        const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false }); }, 120_000);
        waiting.set(id, reply => { clearTimeout(timer); waiting.delete(id); resolve(reply); });
        window.postMessage(text, location.origin);
      });
    },
  });
  function reply(event: MessageEvent) {
    if (event.source !== window || event.origin !== location.origin || event.data?.key !== key) return;
    if (event.data.closed) {
      closed = true;
      subscribers.clear();
      window.removeEventListener("message", reply);
      if (Reflect.get(window, "odLocalAgentV1") === bridge) Reflect.deleteProperty(window, "odLocalAgentV1");
      for (const settle of waiting.values()) settle({ ok: false });
    } else if (event.data.event) {
      for (const callback of subscribers) queueMicrotask(() => callback(event.data.event));
      window.postMessage({ type: "od-local-agent-v1-event", detail: event.data.event }, location.origin);
    } else waiting.get(event.data.id)?.(event.data.reply);
  }
  window.addEventListener("message", reply);
  Object.defineProperty(window, "odLocalAgentV1", { configurable: true, value: bridge });
  window.postMessage({ type: "od-local-agent-v1-ready" }, location.origin);
  return true;
}

export function localChannel(
  view: WebContents, valid: () => boolean,
  invoke: (name: string, input: unknown) => Promise<InvokeResponse>, revoke: () => void,
): { push(event: LocalEvent): void; close(): void } {
  const frame = view.mainFrame;
  const key = JSON.stringify(randomUUID());
  const ref = "window[" + key + "]?.";
  const isolated = (code: string) => view.executeJavaScriptInIsolatedWorld(999, [{ code }]);
  let closed = false;
  const current = () => !closed && valid();
  const stop = () => { if (!closed) revoke(); };
  async function run() {
    if (!await isolated("(" + receive.toString() + ")(" + key + ")") || !current()) return;
    if (!await frame.executeJavaScript("(" + install.toString() + ")(" + key + ")")) return;
    while (current()) {
      const text: unknown = await isolated(ref + "read()");
      if (!current() || typeof text !== "string" || text.length > 131072) return;
      const raw = parseJobObject(text);
      if (!raw || !Number.isSafeInteger(raw.id) || typeof raw.name !== "string") continue;
      if (raw.name === "localAgent.v1.start" &&
          !await isolated(ref + "consume()")) {
        await isolated(ref + "send(" + JSON.stringify({ id: raw.id, reply: { ok: false } }) + ")");
        continue;
      }
      const result = await invoke(raw.name, raw.input);
      if (!current()) return;
      const reply = result.ok ? result : { ok: false, error: { code: result.error.subcode === "localAgent.busy" ? "LOCAL_AGENT_BUSY" : result.error.code } };
      await isolated(ref + "send(" + JSON.stringify({ id: raw.id, reply }) + ")");
    }
  }
  void run().then(stop, stop);
  return {
    push(event) {
      if (current()) void isolated(ref + "send(" + JSON.stringify({ event }) + ")").catch(stop);
    },
    close() {
      closed = true;
      if (!view.isDestroyed()) void isolated(ref + "close()").catch(stop);
    },
  };
}
