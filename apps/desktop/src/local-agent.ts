import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { localChatDirectory, retireLocalChats, sweepLocalChats, SafeJsonFile } from "@open-design/desktop-adapters";
import * as electron from "electron";
import type { BrowserWindow, Session } from "electron";
import type { LocalStartInput, LocalTarget } from "@open-design/bridge-contract";
import type { DesktopShellRuntime } from "./main.js";
import type { Cloud, LocalEvent } from "./local-cloud.js";
import { localDriver } from "./local-drivers.js";
import { LocalTurn } from "./local-turn.js";
import copy from "./i18n/codex.json" with { type: "json" };
import { CapabilityDenied } from "./ipc-transport.js";

export interface LocalDevice { deviceId: string; deviceName: string }
export function localDevice(root: string): LocalDevice {
  const file = new SafeJsonFile({
    filePath: join(root, "local-agent-device.json"), schema: z.uuid(),
    currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 0,
  });
  const deviceId = file.writeIfMissing(randomUUID()).data;
  return { deviceId, deviceName: "OpenDesign " + deviceId.slice(0, 6).toUpperCase() };
}

export interface LocalOwner {
  account: string;
  workspace: string;
  hydration: number;
  profile: Session;
}
export interface LocalPort extends LocalOwner {
  valid(): boolean;
  push(event: LocalEvent): void;
  cloud: Cloud;
  device: LocalDevice;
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

export function runningLocalAgent(runtime: DesktopShellRuntime): boolean { return active.has(runtime); }

export function confirmLocalQuit(win: BrowserWindow, runtime: DesktopShellRuntime, zh: boolean): boolean {
  if (!active.has(runtime)) return true;
  const text = zh ? copy.zh : copy.en;
  try {
    return electron.dialog.showMessageBoxSync(win, {
      message: text.quit, buttons: text.quitButtons, defaultId: 0, cancelId: 0, noLink: true,
    }) === 1;
  } catch { console.warn("Quit confirmation unavailable"); return false; }
}

export function stopLocalAgent(runtime: DesktopShellRuntime, interrupted = false): Promise<void> | undefined {
  const item = active.get(runtime);
  if (!item) return;
  item.controller.abort();
  item.turn?.stop(interrupted);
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
  const selected = localDriver(input.engine);
  if (!selected) throw new CapabilityDenied("PRECONDITION_FAILED");
  const driver = selected;
  const existing = active.get(runtime);
  if (existing) {
    if (!existing.controller.signal.aborted && same(port, existing.owner) && isDeepStrictEqual(existing.input, input)) {
      existing.port = port;
      return existing.started;
    }
    throw new CapabilityDenied("CONFLICT", existing.input.chatId !== input.chatId ? "localAgent.busy" : undefined);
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
  function stop() { if (active.get(runtime) === item) void stopLocalAgent(runtime); }
  const suspend = () => { if (active.get(runtime) === item) void stopLocalAgent(runtime, true); };
  const detach = runtime.appScope.addCleanup(suspend);
  let blocker: number | undefined;
  electron.powerMonitor.on("suspend", suspend);
  const changed = (_: unknown, cookie: Electron.Cookie) => { if (cookie.name === "om_session") stop(); };
  profile.cookies.on("changed", changed);
  cloud.revoked?.addEventListener("abort", stop, { once: true });
  const timer = setInterval(() => {
    const { session, boot } = runtime.getState();
    if (session.phase !== "Active" || session.activeAccountId !== account || session.hydrationId !== hydration ||
        boot.safeModeActive) stop();
  }, 200);

  async function execute(): Promise<void> {
    signal.throwIfAborted();
    try { blocker = electron.powerSaveBlocker.start("prevent-app-suspension"); }
    catch { console.warn("Automatic sleep prevention unavailable"); }
    await cloud.verify(signal);
    if (!port.valid() || signal.aborted) return denied();
    const cwd = await localChatDirectory(runtime.dataRootDir, account, workspace, input.chatId);
    if (!port.valid() || signal.aborted) return denied();
    chatRecord(join(dirname(cwd), "chat.json")).writeIfMissing(input.chatId);
    const grant = await cloud.create(input, port.device);
    item.id = grant.turnId;
    if (signal.aborted) {
      if (!cloud.revoked?.aborted) await cloud.finish("stopped", AbortSignal.timeout(1200));
      return denied();
    }
    const turn = item.turn = new LocalTurn(driver, cwd, input, cloud, grant, event => {
      if (item.port?.valid()) item.port.push(event);
    });
    started.resolve(grant.turnId);
    await turn.done;
  }
  item.done = execute().catch(error => {
    started.reject(error instanceof CapabilityDenied ? error : new CapabilityDenied("FORBIDDEN"));
    if (item.turn) console.warn("Local agent finish was not acknowledged");
  }).finally(() => {
    controller.abort();
    clearInterval(timer);
    electron.powerMonitor.off("suspend", suspend);
    if (blocker !== undefined) {
      try { electron.powerSaveBlocker.stop(blocker); }
      catch { console.warn("Could not release sleep blocker"); }
    }
    profile.cookies.off("changed", changed);
    cloud.revoked?.removeEventListener("abort", stop);
    detach();
    active.delete(runtime);
  });
  return started.promise;
}

function chatRecord(filePath: string) {
  return new SafeJsonFile({
    filePath, schema: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 0,
  });
}

export async function forgetLocal(runtime: DesktopShellRuntime, account: string, chat?: { workspace: string; id: string }): Promise<void> {
  const item = active.get(runtime);
  if (item?.owner.account === account && (!chat || item.owner.workspace === chat.workspace && item.input.chatId === chat.id))
    await stopLocalAgent(runtime);
  await retireLocalChats(runtime.dataRootDir, account, chat);
}

export async function reconcileLocal(runtime: DesktopShellRuntime, port: LocalPort, signal: AbortSignal): Promise<void> {
  await sweepLocalChats(runtime.dataRootDir, port.account, port.workspace, async (path, matches) => {
    if (!port.valid() || signal.aborted) return;
    const id = chatRecord(path).read()?.data;
    if (id && matches(id) && await port.cloud.deleted(id, signal) && port.valid())
      await forgetLocal(runtime, port.account, { workspace: port.workspace, id });
  });
}

export function localActions(runtime: DesktopShellRuntime, port: LocalPort): {
  start(input: LocalStartInput): Promise<{ turnId: string }>;
  stop(input: LocalTarget): Promise<null>;
  replay(input: LocalTarget & { afterSeq: number }): Promise<{ ackSeq: number; events: LocalEvent[] }>;
} {
  return {
    async start(input) { return { turnId: await startLocal(runtime, port, input) }; },
    async stop(input) {
      owned(runtime, port, input);
      await stopLocalAgent(runtime);
      return null;
    },
    async replay(input) {
      const item = owned(runtime, port, input);
      item.port = port;
      const { turn } = item;
      return turn.events.replay(input.afterSeq);
    },
  };
}
