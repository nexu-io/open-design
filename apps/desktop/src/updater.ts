import { cloudTitle } from "./cloud.js";
import { ensureEditorVisible } from "./editor-visibility.js";
import hints from "./i18n/recovery.json" with { type: "json" };
import copy from "./update-messages.json" with { type: "json" };
import { stageResult, updateOutcome, type UpdateFact } from "@open-design/desktop-core";
import { isStudioSite } from "./project-route.js";
import { options, useChinese as chinese } from "./native-options.js";
import { app, dialog, type BrowserWindow } from "electron";
import {
  MissingUpdateError, installBudgetMs, requireUpdateTime, UpdateExpiredError, checkUpdateManifest,
  checkUpdateV2, stageUpdateV2, UpdateStateError, type ClientSource,
  armStartupRecovery, reachedStudio, readUpdateAttempt, startupUpdateStatus, UpdateInstallFailure,
  checkUpdateLocation, cleanUpdateStaging, checkReleaseTime, prepareUpdate, selectUpdateTarget, stageUpdate, updateFailureKind, UpdateLocationError,
  type UpdateSource, type UpdateTarget,
} from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { appId } from "./next-identity.js";
import { packagedSource } from "./update-source.js";
import { readUpdate, UpdateTransportError } from "./update-network.js";
import { hasPreviewRisk, quitBudgetMs, restartContext, type QuitForUpdate } from "./update-restart.js";
import { scheduleUpdates } from "./update-schedule.js";

const messages = { ...copy, date: { zh: hints.updateDate[0]!, en: hints.updateDate[1]! } };

class UpdateWithdrawn extends Error {}

type Staged = NonNullable<Awaited<ReturnType<typeof stageUpdate>>>;
type Prepared = Awaited<ReturnType<typeof prepareUpdate>>;

// A retired account window can still be releasing its staging directory.
const active = new Map<() => void, Promise<void>>();
const automatic = new WeakMap<BrowserWindow, () => Promise<void>>();
let sweep: Promise<void> | undefined;

export async function drainUpdates(): Promise<void> {
  for (const cancel of active.keys()) cancel();
  await Promise.all(active.values());
}

const checks = new WeakMap<BrowserWindow, () => Promise<void>>();
let started = false;

// The pre-Studio probe already handled this launch. Manual checks and the
// normal periodic schedule remain available after a fail-open decision.
const checked = new WeakSet<DesktopShellRuntime>();
export function startupChecked(runtime: DesktopShellRuntime): void {
  checked.add(runtime);
}

export function manualUpdate(win: BrowserWindow): (() => Promise<void>) | undefined {
  return checks.get(win);
}

export function updateTarget(): UpdateTarget | undefined {
  if (!app.isPackaged) return;
  const version = app.getVersion();
  return selectUpdateTarget(packagedSource(version), process.platform, process.arch, version);
}

export async function confirmRevealBackup(
  win: BrowserWindow, previous: string, zh: boolean, signal: AbortSignal,
): Promise<boolean> {
  const choice = await dialog.showMessageBox(ensureEditorVisible(win), {
    signal, defaultId: 0, cancelId: 0,
    message: (zh ? "已找到更新前的版本 " : "Previous version found: ") + previous,
    detail: zh ? "请先备份本机数据并联系支持。旧版可能无法读取新版草稿，请勿直接打开。" :
      "Back up your local data and contact support. Do not open the previous app directly. It may not read newer drafts.",
    buttons: zh ? ["关闭", "在访达中显示"] : ["Close", "Show in Finder"],
  });
  return choice.response === 1;
}

// An error page, a login redirect or a crash before Studio loads must not
// spend the one recovery launch. The installer notice has its own receipt.
export function watchStudioRecovery(view: Electron.WebContents, root: string, channel: ClientSource["channel"]): void {
  let committed = false;
  function navigate(_: Electron.Event, url: string, status: number): void {
    committed = status >= 200 && status < 400 && isStudioSite(url);
  }
  function loaded(): void {
    if (!committed || !isStudioSite(view.getURL())) return;
    view.off("did-navigate", navigate);
    view.off("did-finish-load", loaded);
    reachedStudio(root, channel);
  }
  view.on("did-navigate", navigate);
  view.on("did-finish-load", loaded);
}

export function attachUpdater(
  win: BrowserWindow, runtime: DesktopShellRuntime,
  quit: QuitForUpdate,
): void {
  const target = updateTarget();
  if (!target) return;
  const source = packagedSource(target.version);
  if ("channel" in source && startupUpdateStatus(runtime.dataRootDir, source.channel, target) === "recover") {
    startupChecked(runtime);
    watchStudioRecovery(win.webContents, runtime.dataRootDir, source.channel);
  }
  const check = (manual: boolean, retry?: () => void) =>
    checkForUpdate(win, runtime, quit, source, target, prepareUpdate, manual, checkUpdateLocation, retry);
  const scheduled = (retry: () => void) => check(false, retry);
  checks.set(win, () => check(true));
  win.once("ready-to-show", () => {
    const startup = !started;
    started = true;
    if (!startup) return scheduleUpdates(win, scheduled, false);
    let automatic = false;
    void startupUpdate(win, runtime.dataRootDir, target.version, async manual => {
      if (manual) await check(true);
      else automatic = true;
    }, () => runtime.getState().boot.safeModeActive).catch(() => {
      console.warn("Desktop update notice unavailable");
    }).finally(() => {
      if (!win.isDestroyed()) scheduleUpdates(win, scheduled, automatic && !checked.has(runtime));
    });
  });
}

export async function reportInstallFailure(error: unknown): Promise<void> {
  const zh = chinese();
  if (error instanceof UpdateExpiredError || (error instanceof UpdateInstallFailure && error.cause instanceof UpdateExpiredError)) {
    app.relaunch({ args: [] });
    dialog.showErrorBox("OpenDesign", zh ? messages.reopen.zh : messages.reopen.en);
  } else dialog.showErrorBox("OpenDesign", zh ?
    "更新失败，请重新打开应用。" : "Update failed. Please reopen the app.");
  if (error instanceof UpdateInstallFailure) await error.acknowledge();
}

export async function startupUpdate(
  win: BrowserWindow, root: string, version: string, check: (manual: boolean) => Promise<void>,
  safeMode = () => false,
): Promise<void> {
  const attempt = readUpdateAttempt(root);
  if (!attempt) return check(false);
  const outcome = updateOutcome(attempt.previous, attempt.next, version);
  if (outcome === "installed") {
    await attempt.acknowledge();
    return check(false);
  }
  if (win.isDestroyed()) return;
  const zh = chinese();
  if (safeMode()) {
    await dialog.showMessageBox(ensureEditorVisible(win), {
      type: "warning", buttons: [zh ? "好" : "OK"],
      message: zh ? "更新未完成。请退出安全模式，正常启动后再试。" :
        "The update did not finish. Exit safe mode and restart normally to retry.",
    });
    return;
  }
  const unchanged = outcome === "unchanged";
  const choice = await dialog.showMessageBox(ensureEditorVisible(win), {
    type: "warning", defaultId: 1, cancelId: 1,
    message: zh
      ? unchanged ? "更新没有装上，当前仍是旧版本，你的内容没有受影响" : "当前运行的版本与更新目标不同，你的内容没有受影响"
      : unchanged ? "The update didn’t install. You’re still on the previous version. Your content is unaffected."
        : "The running version differs from the update target. Your content is unaffected.",
    buttons: zh ? ["重试", "以后再说"] : ["Retry", "Later"],
  });
  if (win.isDestroyed() || safeMode()) return;
  await attempt.acknowledge();
  if (choice.response === 0 && !win.isDestroyed()) await check(true);
}

export async function checkForUpdate(
  win: BrowserWindow, runtime: DesktopShellRuntime,
  quit: QuitForUpdate,
  feed: UpdateSource | ClientSource, target: UpdateTarget, prepareInstall: typeof prepareUpdate, manual = false,
  preflight: typeof checkUpdateLocation = checkUpdateLocation, retry?: () => void,
  startup?: { signal: AbortSignal; expected: Staged["item"]; explain(message: string): void },
): Promise<void> {
  const abort = new AbortController();
  let pending: "download" | "upgrade" | undefined;
  let version = "";
  function settle(fact: UpdateFact): void {
    if (!pending) return;
    pending = undefined;
    runtime.reports?.update(fact, version);
  }
  function abortOnClose(): void { abort.abort(); }
  function cancel(): void {
    abort.abort();
    if (pending) settle(stageResult(pending, true, false));
  }
  function available(): boolean {
    const { boot, quit, session } = runtime.getState();
    return !startup?.signal.aborted && !abort.signal.aborted && !win.isDestroyed() && win.isEnabled() && !boot.safeModeActive && quit.phase === "Idle" &&
      (session.phase === "Active" || session.phase === "SignedOut") &&
      !runtime.policy.disableAutoUpdates && !runtime.policy.primaryRootRevoked;
  }
  const notice = async (cn: string, en: string) => {
    if (startup) return startup.explain(chinese() ? cn : en);
    if (manual && !abort.signal.aborted && !win.isDestroyed() && win.isEnabled()) {
      await dialog.showMessageBox(ensureEditorVisible(win), { signal: abort.signal, message: chinese() ? cn : en });
    }
  };
  const unavailable = () => console.warn("Desktop update notice unavailable");
  // A manual click joins only its own window's startup check.
  const join = automatic.get(win);
  if (manual && join) return join();
  if (active.size) return notice("正在检查更新…", "Checking for updates…");
  if (!available()) return notice("暂时无法检查更新。", "Cannot check for updates right now.");
  const cleanup = Promise.withResolvers<void>();
  active.set(cancel, cleanup.promise);
  // Destroying the startup window also aborts its signal. The installer
  // still owns the handoff outcome after the shutdown commit.
  startup?.signal.addEventListener("abort", abortOnClose, { once: true });
  if (!manual) automatic.set(win, () => {
    manual = true;
    return cleanup.promise;
  });
  win.once("closed", cancel);
  let staged: Staged | undefined;
  let prepared: Prepared | undefined;
  let installed = false;
  let phase: "update.stage" | "update.prepare" | "update.expired" | undefined;
  try {
    // The shell already holds the single-instance lock. Never sweep again
    // during account switches, when another window could still be staging.
    const parent = runtime.dataRootDir;
    await (sweep ??= cleanUpdateStaging(parent).catch(() => console.warn("Update cleanup deferred")));
    if (!available()) return;
    const downloads = () => app.getPath("downloads");
    phase = "update.stage";
    const client = "channel" in feed ? {
      source: feed, target, root: parent, read: readUpdate,
      state: () => ({ policy: runtime.policy, effectiveArch: runtime.getState().updater.effectiveArch }),
    } : undefined;
    const admit = async (item: Staged["item"]) => {
      if (!available() || runtime.policy.revokedShellVersions.includes(item.version)) return false;
      if (startup && (!item.requiredAtStartup || item.version !== startup.expected.version ||
          item.sha256 !== startup.expected.sha256 || item.size !== startup.expected.size)) return false;
      // Each verified per-target manifest lists exactly one complete release.
      runtime.dispatch({
        type: "UPDATE_FEED_SEEN", version: item.version, listedInReleasesJson: true,
        arm64MigrationEnabled: false, monotonicNowMs: Math.round(performance.now()),
      });
      if (runtime.getState().updater.effectiveArch !== item.arch) return false;
      await preflight(target, process.execPath, downloads, abort.signal);
      if (!available()) return false;
      version = item.version;
      pending = "download";
      return true;
    };
    staged = client ? await stageUpdateV2(client, abort.signal, admit)
      : await stageUpdate(feed, target, parent, abort.signal, admit, readUpdate);
    // Both readers return only after size, digest, sync and close.
    if (staged) settle("download-success");
    if (!available()) return;
    phase = undefined;
    if (!staged) return await notice("暂无可用更新。", "No updates available.");
    pending = "upgrade";
    phase = "update.prepare";
    prepared = await prepareInstall(staged, target, {
      dataRoot: parent, downloads, team: runtime.manifest.signing.appleTeamId, identifier: appId, execPath: process.execPath,
      relaunch: execPath => app.relaunch({ execPath, args: [] }),
    }, abort.signal);
    if (!available()) return;
    phase = undefined;
    const zh = chinese();
    let preview = !prepared.start && await hasPreviewRisk(runtime, abort.signal);
    if (!available()) return;
    const choice = startup ? { response: 1 } : await dialog.showMessageBox(ensureEditorVisible(win), {
      ...(staged.item.requiredAtStartup && options().automaticUpdates ?
        { detail: messages.startup[zh ? "zh" : "en"].next } : {}),
      signal: abort.signal, type: preview ? "warning" : "info", defaultId: 0, cancelId: 0,
      ...(preview ? messages.preview[zh ? "zh" : "en"] : {
        message: zh ? "重启并更新到 " + staged.item.version + "？" : "Restart to install " + staged.item.version + "?",
        buttons: zh ? ["稍后", "重启并更新"] : ["Later", "Restart and update"],
      }),
    });
    if (!available()) return;
    if (choice.response !== 1) return settle(preview ? "upgrade-cancelled" : "upgrade-later");
    manual = true;
    // Windows can spend 30s starting PowerShell. Keep editors usable and
    // reserve the separate restart budget for the final checks and flush.
    let assertReady: (() => void) | undefined;
    if (prepared.start) {
      const current = restartContext(runtime);
      const title = win.getTitle();
      const updating = cloudTitle(zh, messages.startup[zh ? "zh" : "en"].updating);
      win.setTitle(updating);
      phase = "update.prepare";
      try { assertReady = await prepared.start(); }
      finally {
        if (!win.isDestroyed() && win.getTitle() === updating) win.setTitle(title);
      }
      phase = undefined;
      if (!available() || !current()) return;
      preview = await hasPreviewRisk(runtime, abort.signal);
      if (!available() || !current()) return;
      if (preview) {
        const consent = await dialog.showMessageBox(ensureEditorVisible(win), {
          ...messages.preview[zh ? "zh" : "en"], type: "warning", signal: abort.signal, defaultId: 0, cancelId: 0,
        });
        if (consent.response !== 1 || !available() || !current()) return settle("upgrade-cancelled");
      }
      assertReady();
    }
    // Committing a restart destroys the editor before running install().
    win.off("closed", cancel);
    win.once("closed", abortOnClose);
    const { item } = staged;
    const candidate = prepared;
    let expires = item.notAfterMs;
    let validFrom = item.notBeforeMs;
    const stillFresh = (reserve = 0) => {
      requireUpdateTime(expires, reserve);
      checkReleaseTime({ ...item, notBeforeMs: validFrom, notAfterMs: expires });
      if (runtime.getState().boot.safeModeActive || runtime.policy.primaryRootRevoked || runtime.policy.disableAutoUpdates ||
          runtime.policy.revokedShellVersions.includes(item.version)) throw new UpdateWithdrawn();
    };
    let busyNotice = false;
    installed = await quit(async () => {
      try {
        stillFresh();
        await candidate.install(expires);
        settle("handoff");
      } catch (error) {
        settle("upgrade-failure");
        throw error;
      }
    }, async signal => {
      const deadline = AbortSignal.any([signal, abort.signal]);
      const fresh = client ? await checkUpdateV2(client, deadline, item)
        : await checkUpdateManifest(feed, target, deadline, readUpdate);
      if (!fresh || (startup && !fresh.requiredAtStartup) || fresh.version !== item.version || fresh.sha256 !== item.sha256 || fresh.size !== item.size) {
        throw new UpdateWithdrawn();
      }
      expires = Math.min(expires, fresh.notAfterMs);
      validFrom = Math.max(validFrom, fresh.notBeforeMs);
      await candidate.recheck(deadline);
      deadline.throwIfAborted();
      return () => {
        startup?.signal.throwIfAborted();
        stillFresh(quitBudgetMs + installBudgetMs);
        assertReady?.();
        if (client && fresh.requiredAtStartup) armStartupRecovery(parent, client.source.channel, target);
      };
    }, preview, () => { busyNotice = true; });
    if (!installed) settle("upgrade-cancelled");
    if (!installed && !busyNotice && available()) {
      await notice(messages.paused.zh, messages.paused.en);
    }
  } catch (error) {
    const offline = (error instanceof UpdateTransportError && error.kind === "offline") || updateFailureKind(error) === "network";
    if (pending) settle(stageResult(pending, abort.signal.aborted || error instanceof UpdateWithdrawn, offline));
    if (phase && !abort.signal.aborted && !(error instanceof UpdateLocationError)) runtime.reports?.record(phase, error);
    if (error instanceof UpdateWithdrawn) {
      return await notice(messages.withdrawn.zh, messages.withdrawn.en).catch(unavailable);
    }
    if (error instanceof UpdateExpiredError) {
      return await notice(messages.expired.zh, messages.expired.en).catch(unavailable);
    }
    if (error instanceof MissingUpdateError && "channel" in feed) {
      return await notice(messages.missing.zh, messages.missing.en).catch(unavailable);
    }
    if (error instanceof UpdateStateError) {
      return await notice(messages.history.zh, messages.history.en).catch(unavailable);
    }
    if (error instanceof UpdateTransportError) {
      // Preserve the user-facing notice and retry policy for HTTP failures.
      const message = error.kind === "service" ? "offline" : error.kind;
      if (message === "offline" && phase === "update.stage") retry?.();
      const { zh: cn, en } = messages[message];
      return await notice(cn, en).catch(unavailable);
    }
    if (error instanceof UpdateLocationError && available()) {
      const message = chinese()
        ? "当前位置无法更新。请退出应用，把这版 OpenDesign 移到「应用程序」后重新打开。若有同名应用，请放进单独的文件夹，不要覆盖。"
        : "Cannot update here. Quit and move this copy of OpenDesign to Applications, then reopen it. Use a separate folder if another app has the same name.";
      await dialog.showMessageBox(ensureEditorVisible(win), { signal: abort.signal, message }).catch(unavailable);
      return;
    }
    if (!available()) return;
    console.warn("Desktop update unavailable");
    if (!manual && !startup) return;
    const kind = updateFailureKind(error);
    if (startup && kind === "other") {
      const key = chinese() ? "zh" : "en";
      return startup.explain(phase === "update.prepare" ? messages.startup[key].prepare : messages.network[key]);
    }
    const { zh: cn, en } = messages[kind];
    await notice(cn, en).catch(unavailable);
  } finally {
    startup?.signal.removeEventListener("abort", abortOnClose);
    automatic.delete(win);
    win.off("closed", cancel);
    win.off("closed", abortOnClose);
    if (pending) settle(stageResult(pending, true, false));
    try {
      if (!installed) await (prepared ? prepared.discard() : staged?.dispose());
    } catch { console.warn("Update cleanup deferred"); }
    finally {
      active.delete(cancel);
      cleanup.resolve();
    }
  }
}
