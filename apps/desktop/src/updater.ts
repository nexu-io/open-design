import { app, dialog, type BrowserWindow } from "electron";
import { resolve } from "node:path";
import {
  checkReleaseTime, prepareMacUpdate, prepareWindowsUpdate, stageUpdate,
  type UpdateSource, type UpdateTarget,
} from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { appId } from "./next-identity.js";

// Release approval supplies both values in the sealed build. No runtime overrides.
const source: UpdateSource = { url: "", publicKeyPem: "" };

type Staged = NonNullable<Awaited<ReturnType<typeof stageUpdate>>>;
type Prepared = { install(): Promise<void>; discard(): Promise<void> };

async function prepare(staged: Staged, target: UpdateTarget, team: string): Promise<Prepared> {
  if (target.platform === "darwin") {
    const execPath = process.execPath;
    const mac = await prepareMacUpdate(staged.file, staged.item, resolve(execPath, "../../.."),
      target.version, team, appId);
    await staged.dispose().catch(() => {});
    return {
      discard: mac.discard,
      async install() { await mac.install(); app.relaunch({ execPath }); },
    };
  }
  const install = await prepareWindowsUpdate(staged.file, staged.item, target.version);
  return { install, discard: staged.dispose };
}

export function attachUpdater(
  win: BrowserWindow, runtime: DesktopShellRuntime,
  quit: (install: () => Promise<void>) => Promise<boolean>,
): void {
  const { platform, arch } = process;
  if (!source.url || !source.publicKeyPem || !app.isPackaged ||
      (platform !== "darwin" && platform !== "win32") || (arch !== "arm64" && arch !== "x64") ||
      !source.url.startsWith("https://")) return;
  win.once("ready-to-show", () => {
    void checkForUpdate(win, runtime, quit, source, { platform, arch, version: app.getVersion() }, prepare);
  });
}

export async function checkForUpdate(
  win: BrowserWindow, runtime: DesktopShellRuntime,
  quit: (install: () => Promise<void>) => Promise<boolean>,
  feed: UpdateSource, target: UpdateTarget, prepareInstall: typeof prepare,
): Promise<void> {
  const abort = new AbortController();
  function cancel(): void { abort.abort(); }
  function available(): boolean {
    const { boot, quit, session } = runtime.getState();
    return !win.isDestroyed() && win.isEnabled() && !boot.safeModeActive && quit.phase === "Idle" &&
      (session.phase === "Active" || session.phase === "SignedOut") &&
      !runtime.policy.disableAutoUpdates && !runtime.policy.primaryRootRevoked;
  }
  if (!available()) return;
  win.once("closed", cancel);
  let staged: Staged | undefined;
  let prepared: Prepared | undefined;
  let installed = false;
  try {
    staged = await stageUpdate(feed, target, app.getPath("userData"), abort.signal, item => {
      if (!available() || runtime.policy.revokedShellVersions.includes(item.version)) return false;
      // Each verified per-target manifest lists exactly one complete release.
      runtime.dispatch({
        type: "UPDATE_FEED_SEEN", version: item.version, listedInReleasesJson: true,
        arm64MigrationEnabled: false, monotonicNowMs: Math.round(performance.now()),
      });
      return runtime.getState().updater.effectiveArch === item.arch;
    });
    if (!staged || !available()) return;
    prepared = await prepareInstall(staged, target, runtime.manifest.signing.appleTeamId);
    if (!available()) return;
    const zh = app.getLocale().startsWith("zh");
    const choice = await dialog.showMessageBox(win, {
      type: "info", defaultId: 0, cancelId: 0,
      message: zh ? "重启并更新到 " + staged.item.version + "？" : "Restart to install " + staged.item.version + "?",
      buttons: zh ? ["稍后", "重启并更新"] : ["Later", "Restart and update"],
    });
    if (choice.response !== 1 || !available()) return;
    checkReleaseTime(staged.item);
    installed = await quit(prepared.install);
  } catch {
    if (!abort.signal.aborted) console.warn("Desktop update unavailable");
  } finally {
    win.off("closed", cancel);
    if (!installed) await (prepared ? prepared.discard() : staged?.dispose())?.catch(() => {});
  }
}
