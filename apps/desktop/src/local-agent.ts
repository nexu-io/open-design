import { dialog, type BrowserWindow, type Session } from "electron";
import type { LocalStartInput, LocalTarget } from "@open-design/bridge-contract";
import type { DesktopShellRuntime } from "./main.js";
import type { Cloud, LocalEvent } from "./local-cloud.js";
import { LocalTurn } from "./local-turn.js";
import copy from "./i18n/codex.json" with { type: "json" };
import { CapabilityDenied } from "./ipc-transport.js";

export interface LocalOwner {
  account: string;
  workspace: string;
  hydration: number;
  profile: Session;
}
export interface LocalPort extends LocalOwner {
  valid(): boolean;
  ask(kind: "confirm" | "command" | "file", detail: string, signal: AbortSignal): Promise<boolean>;
  push(event: LocalEvent): void;
  cloud: Cloud;
}
interface Active {
  owner: LocalOwner;
  input: LocalStartInput;
  controller: AbortController;
  started: Promise<string>;
  done: Promise<void>;
  turn?: LocalTurn;
  id?: string;
  port?: LocalPort;
}

const active = new WeakMap<DesktopShellRuntime, Active>();
const denied = (): never => { throw new CapabilityDenied("FORBIDDEN"); };
const same = (a: LocalOwner, b: LocalOwner) => a.account === b.account && a.workspace === b.workspace &&
  a.hydration === b.hydration && a.profile === b.profile;

export function runningCodex(runtime: DesktopShellRuntime): boolean { return active.has(runtime); }

export function confirmCodexQuit(win: BrowserWindow, runtime: DesktopShellRuntime, zh: boolean): boolean {
  if (!active.has(runtime)) return true;
  const text = zh ? copy.zh : copy.en;
  try {
    return dialog.showMessageBoxSync(win, {
      message: text.quit, buttons: text.quitButtons, defaultId: 0, cancelId: 0, noLink: true,
    }) === 1;
  } catch { console.warn("Quit confirmation unavailable"); return false; }
}

export function stopStudioCodex(runtime: DesktopShellRuntime): Promise<void> | undefined {
  const item = active.get(runtime);
  if (!item) return;
  item.controller.abort();
  item.turn?.stop();
  return item.done;
}

export function detachLocalPort(runtime: DesktopShellRuntime, port: LocalPort): void {
  const item = active.get(runtime);
  if (item?.port === port) delete item.port;
}

function owned(runtime: DesktopShellRuntime, port: LocalPort, target: LocalTarget): Active & { turn: LocalTurn } {
  const item = active.get(runtime);
  if (!port.valid() || !item?.turn || !same(item.owner, port) || item.id !== target.turnId ||
      item.input.chatId !== target.chatId) return denied();
  return item as Active & { turn: LocalTurn };
}

async function startLocal(runtime: DesktopShellRuntime, port: LocalPort, input: LocalStartInput): Promise<string> {
  if (!port.valid()) return denied();
  const existing = active.get(runtime);
  if (existing) {
    if (!existing.controller.signal.aborted && same(port, existing.owner) && existing.input.chatId === input.chatId && existing.input.requestId === input.requestId) {
      existing.port = port;
      return existing.started;
    }
    throw new CapabilityDenied("QUOTA_EXCEEDED");
  }
  const { account, workspace, hydration, profile, cloud } = port;
  const controller = new AbortController();
  const { signal } = controller;
  const started = Promise.withResolvers<string>();
  const item: Active = {
    owner: { account, workspace, hydration, profile }, input, controller, port,
    started: started.promise, done: Promise.resolve(),
  };
  active.set(runtime, item);
  function stop() { if (active.get(runtime) === item) void stopStudioCodex(runtime); }
  const detach = runtime.appScope.addCleanup(stop);
  const changed = (_: unknown, cookie: Electron.Cookie) => { if (cookie.name === "om_session") stop(); };
  profile.cookies.on("changed", changed);
  const timer = setInterval(() => {
    const { session, boot } = runtime.getState();
    if (session.phase !== "Active" || session.activeAccountId !== account || session.hydrationId !== hydration ||
        boot.safeModeActive) stop();
  }, 200);

  async function execute(): Promise<void> {
    if (!await port.ask("confirm", input.prompt.slice(0, 512), signal) || signal.aborted || !port.valid()) return denied();
    await cloud.verify(signal);
    if (!port.valid() || signal.aborted) return denied();
    const grant = await cloud.create(input);
    item.id = grant.turnId;
    if (signal.aborted) {
      await cloud.finish("stopped", undefined, AbortSignal.timeout(1200));
      return denied();
    }
    const turn = item.turn = new LocalTurn(input, cloud, grant, event => {
      if (item.port?.valid()) item.port.push(event);
    });
    started.resolve(grant.turnId);
    await turn.done;
  }
  item.done = execute().catch(() => {
    started.reject(new CapabilityDenied("FORBIDDEN"));
    if (item.turn) console.warn("Local Codex finish was not acknowledged");
  }).finally(() => {
    controller.abort();
    clearInterval(timer);
    profile.cookies.off("changed", changed);
    detach();
    active.delete(runtime);
  });
  return started.promise;
}

export function localActions(runtime: DesktopShellRuntime, port: LocalPort): {
  start(input: LocalStartInput): Promise<{ turnId: string }>;
  stop(input: LocalTarget): Promise<null>;
  replay(input: LocalTarget & { afterSeq: number }): Promise<{ ackSeq: number; events: LocalEvent[]; pending: ReturnType<LocalTurn["pending"]> }>;
  approve(input: LocalTarget & { approvalId: string; allow: boolean }): Promise<null>;
} {
  return {
    async start(input) { return { turnId: await startLocal(runtime, port, input) }; },
    async stop(input) {
      owned(runtime, port, input);
      await stopStudioCodex(runtime);
      return null;
    },
    async replay(input) {
      const item = owned(runtime, port, input);
      item.port = port;
      const { turn } = item;
      return { ...turn.events.replay(input.afterSeq), pending: turn.pending() };
    },
    async approve(input) {
      const { turn, controller } = owned(runtime, port, input);
      const pending = turn.pending();
      if (!pending || pending.approvalId !== input.approvalId) return denied();
      const allow = input.allow && await port.ask(pending.kind, pending.summary, controller.signal);
      if (!port.valid() || !turn.approve(pending.approvalId, allow)) return denied();
      return null;
    },
  };
}
