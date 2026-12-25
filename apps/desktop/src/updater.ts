import { app, dialog, type BrowserWindow } from "electron";
import {
  installBudgetMs, requireUpdateTime, UpdateExpiredError,
  checkUpdateLocation, cleanUpdateStaging, checkReleaseTime, prepareUpdate, selectUpdateTarget, stageUpdate, updateFailureKind, UpdateLocationError,
  type UpdateSource, type UpdateTarget,
} from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { appId } from "./next-identity.js";
import { packagedSource } from "./update-source.js";
import { checkUpdateV2, stageUpdateV2, UpdateStateError, type ClientSource } from "@open-design/desktop-adapters";
import { readUpdate, UpdateTransportError } from "./update-network.js";
import { quitBudgetMs, type Recheck } from "./update-restart.js";
import { scheduleUpdates } from "./update-schedule.js";

type Staged = NonNullable<Awaited<ReturnType<typeof stageUpdate>>>;
type Prepared = Awaited<ReturnType<typeof prepareUpdate>>;

// A retired account window can still be releasing its staging directory.
const active = new Map<AbortController, Promise<void>>();
const automatic = new WeakMap<BrowserWindow, () => Promise<void>>();
let sweep: Promise<void> | undefined;

export async function drainUpdates(): Promise<void> {
  for (const controller of active.keys()) controller.abort();
  await Promise.all(active.values());
}

const checks = new WeakMap<BrowserWindow, () => Promise<void>>();
let started = false;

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
  const choice = await dialog.showMessageBox(win, {
    signal, defaultId: 0, cancelId: 0,
    message: (zh ? "已找到更新前的版本 " : "Previous version found: ") + previous,
    detail: zh ? "请先备份本机数据并联系支持。旧版可能无法读取新版草稿，请勿直接打开。" :
      "Back up your local data and contact support. Do not open the previous app directly. It may not read newer drafts.",
    buttons: zh ? ["关闭", "在访达中显示"] : ["Close", "Show in Finder"],
  });
  return choice.response === 1;
}

export function attachUpdater(
  win: BrowserWindow, runtime: DesktopShellRuntime,
  quit: (install: () => Promise<void>, recheck?: Recheck) => Promise<boolean>,
): void {
  const target = updateTarget();
  if (!target) return;
  const source = packagedSource(target.version);
  const check = (manual: boolean) => checkForUpdate(win, runtime, quit, source, target, prepareUpdate, manual);
  checks.set(win, () => check(true));
  win.once("ready-to-show", () => {
    const startup = !started;
    started = true;
    if ("channel" in source) scheduleUpdates(win, () => check(false), startup);
    else if (startup) void check(false);
  });
}

export async function checkForUpdate(
  win: BrowserWindow, runtime: DesktopShellRuntime,
  quit: (install: () => Promise<void>, recheck?: Recheck) => Promise<boolean>,
  feed: UpdateSource | ClientSource, target: UpdateTarget, prepareInstall: typeof prepareUpdate, manual = false,
  preflight: typeof checkUpdateLocation = checkUpdateLocation,
): Promise<void> {
  const abort = new AbortController();
  function cancel(): void { abort.abort(); }
  function available(): boolean {
    const { boot, quit, session } = runtime.getState();
    return !abort.signal.aborted && !win.isDestroyed() && win.isEnabled() && !boot.safeModeActive && quit.phase === "Idle" &&
      (session.phase === "Active" || session.phase === "SignedOut") &&
      !runtime.policy.disableAutoUpdates && !runtime.policy.primaryRootRevoked;
  }
  const notice = async (cn: string, en: string) => {
    if (manual && !abort.signal.aborted && !win.isDestroyed() && win.isEnabled()) {
      await dialog.showMessageBox(win, { signal: abort.signal, message: app.getLocale().startsWith("zh") ? cn : en });
    }
  };
  // A manual click joins only its own window's startup check.
  const join = automatic.get(win);
  if (manual && join) return join();
  if (active.size) return notice("正在检查更新…", "Checking for updates…");
  if (!available()) return notice("暂时无法检查更新。", "Cannot check for updates right now.");
  const cleanup = Promise.withResolvers<void>();
  active.set(abort, cleanup.promise);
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
    await (sweep ??= cleanUpdateStaging(parent).catch(() => {}));
    if (!available()) return;
    const downloads = () => app.getPath("downloads");
    phase = "update.stage";
    const client = "channel" in feed ? {
      source: feed, target, root: parent, read: readUpdate,
      state: () => ({ policy: runtime.policy, effectiveArch: runtime.getState().updater.effectiveArch }),
    } : undefined;
    const admit = async (item: Staged["item"]) => {
      if (!available() || runtime.policy.revokedShellVersions.includes(item.version)) return false;
      // Each verified per-target manifest lists exactly one complete release.
      runtime.dispatch({
        type: "UPDATE_FEED_SEEN", version: item.version, listedInReleasesJson: true,
        arm64MigrationEnabled: false, monotonicNowMs: Math.round(performance.now()),
      });
      if (runtime.getState().updater.effectiveArch !== item.arch) return false;
      await preflight(target, process.execPath, downloads, abort.signal);
      return available();
    };
    staged = client ? await stageUpdateV2(client, abort.signal, admit)
      : await stageUpdate(feed, target, parent, abort.signal, admit);
    if (!available()) return;
    phase = undefined;
    if (!staged) return await notice("暂无可用更新。", "No updates available.");
    phase = "update.prepare";
    prepared = await prepareInstall(staged, target, {
      dataRoot: parent, downloads, team: runtime.manifest.signing.appleTeamId, identifier: appId, execPath: process.execPath,
      relaunch: execPath => app.relaunch({ execPath, args: [] }),
    }, abort.signal);
    if (!available()) return;
    phase = undefined;
    const zh = app.getLocale().startsWith("zh");
    const choice = await dialog.showMessageBox(win, {
      signal: abort.signal, type: "info", defaultId: 0, cancelId: 0,
      message: zh ? "重启并更新到 " + staged.item.version + "？" : "Restart to install " + staged.item.version + "?",
      buttons: zh ? ["稍后", "重启并更新"] : ["Later", "Restart and update"],
    });
    if (choice.response !== 1 || !available()) return;
    const { item } = staged;
    const candidate = prepared;
    if (client) {
      manual = true;
      let expires = item.notAfterMs;
      const stillFresh = (reserve = 0) => {
        requireUpdateTime(expires, reserve);
        checkReleaseTime(item);
        if (runtime.policy.primaryRootRevoked || runtime.policy.disableAutoUpdates ||
            runtime.policy.revokedShellVersions.includes(item.version)) throw Error("Update withdrawn");
      };
      installed = await quit(async () => {
        stillFresh();
        await candidate.install(expires);
      }, async signal => {
        const deadline = AbortSignal.any([signal, abort.signal]);
        const fresh = await checkUpdateV2(client, deadline, item);
        if (!fresh) throw Error("Update withdrawn");
        expires = Math.min(expires, fresh.notAfterMs);
        await candidate.recheck?.(deadline);
        deadline.throwIfAborted();
        return () => stillFresh(quitBudgetMs + installBudgetMs);
      });
    } else {
      await candidate.recheck?.();
      if (!available()) return;
      phase = "update.expired";
      checkReleaseTime(item);
      phase = undefined;
      installed = await quit(candidate.install);
    }
  } catch (error) {
    if (error instanceof UpdateExpiredError) {
      return await notice("更新有效期不足，未安装。请稍后重新检查。",
        "Too little time remains to install this update. Check again later.").catch(() => {});
    }
    if (error instanceof UpdateStateError) {
      return await notice("无法读取或保存更新记录。请检查本地存储并联系支持。",
        "Cannot read or save update history. Check local storage and contact support.").catch(() => {});
    }
    if (error instanceof UpdateTransportError) {
      const messages = {
        proxy: ["代理服务器需要登录。请在系统中登录代理后重试。", "Sign in to your system proxy and try again."],
        certificate: ["无法验证更新服务器的证书，请检查系统时间和证书设置。", "Cannot verify the update server certificate. Check the system clock and certificates."],
        offline: ["无法连接更新服务器，请检查网络后重试。", "Cannot reach the update server. Check the network and try again."],
        redirect: ["更新地址发生跳转，已停止安装。", "The update server redirected the request. Installation stopped."],
      } as const;
      const [cn, en] = messages[error.kind];
      return await notice(cn, en).catch(() => {});
    }
    if (error instanceof UpdateLocationError && available()) {
      const message = app.getLocale().startsWith("zh")
        ? "当前位置无法更新。请退出应用，把这版 OpenDesign 移到「应用程序」后重新打开。若有同名应用，请放进单独的文件夹，不要覆盖。"
        : "Cannot update here. Quit and move this copy of OpenDesign to Applications, then reopen it. Use a separate folder if another app has the same name.";
      await dialog.showMessageBox(win, { signal: abort.signal, message }).catch(() => {});
      return;
    }
    if (!abort.signal.aborted) runtime.reports?.record(phase);
    if (!available()) return;
    console.warn("Desktop update unavailable");
    if (!manual) return;
    const messages = {
      disk: ["磁盘空间不足。请腾出空间后再次检查更新。",
        "There is not enough disk space. Free up space and check for updates again."],
      network: ["无法下载更新。请检查网络连接，稍后再试。",
        "Could not download the update. Check your network connection and try again later."],
      verification: ["无法验证更新，已停止安装。请重新检查更新。如果仍无法验证，请联系支持。",
        "The update could not be verified. Check for updates again. If verification still fails, contact support."],
      other: ["检查更新失败。请稍后重试。如果仍然失败，请联系支持。",
        "Update check failed. Try again later. If the problem continues, contact support."],
    } as const;
    const [cn, en] = messages[updateFailureKind(error)];
    await notice(cn, en).catch(() => {});
  } finally {
    automatic.delete(win);
    win.off("closed", cancel);
    try {
      if (!installed) await (prepared ? prepared.discard() : staged?.dispose());
    } catch { /* Retry stale downloads after the next launch. */ }
    finally {
      active.delete(abort);
      cleanup.resolve();
    }
  }
}
