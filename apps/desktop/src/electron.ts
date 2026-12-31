import { initializeCloud, cloud, markCloudWindow } from "./cloud.js";
import { cloudMenu } from "./cloud-menu.js";
import { startDesktop, notifyDatabaseRecovery } from "./startup-storage.js";
import { bundledReportSource } from "./report-policy.js";
import { attachReportEvents, trackMainWindows } from "./window-health.js";
import { useChinese as chinese } from "./native-options.js";
import { beforeStudio } from "./startup-update.js";
import { confirmRevealBackup } from "./updater.js";
import { hardwareAccelerationEnabled, preferencesMenu } from "./preferences.js";
import { openAccountWindows } from "./account-windows.js";
import { appId, internalName, displayName } from "./next-identity.js";
import { attachLinks } from "./deep-links.js";
import { armStartup, configureDesktopPaths } from "./startup.js";
import { supportMenu } from "./support-menu.js";
import { attachLocalAgents } from "./agent-connect.js";
import { createLocalAgentDaemonController } from "./local-agent-daemon.js";
import { app, BrowserWindow, dialog, net, shell } from "electron";
import { processFault } from "@open-design/desktop-core";
import { TelemetryGate, activationRequest, checkBackups, fireAndLog, locateUpdateBackup, sanitizeProcessArgv } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell, loadDistributionManifest } from "./main.js";
import { installMenu } from "./menu.js";
import { attachWindowChrome, windowChromeOptions } from "./window-chrome.js";
import { attachWindowTheme } from "./window-theme.js";
import { attachStudio, installStudioPermissions } from "./studio.js";
import { attachContextMenu, configureSpelling } from "./context-menu.js";
import { createWindowState } from "./window-state.js";

startDesktop(launchDesktop);
function launchDesktop(): void {
  const { protocols, distributionId } = loadDistributionManifest();
  const selection = initializeCloud(app.getPath("userData"), app.isPackaged);
  const root = configureDesktopPaths(app);
  configureSpelling();
  const args = sanitizeProcessArgv(process.argv, protocols);
  const scheme = protocols.length === 1 ? protocols[0]! : "";
  const activation = activationRequest(process.argv.slice(1), scheme);
  if (app.isPackaged && args.rejectedFlags.length) {
    app.exit(1);
    return;
  }
  if (!app.requestSingleInstanceLock({ activation })) {
    app.quit();
    return;
  }
  const testBuild = app.name === internalName;
  const opening = new AbortController();
  const bindActivation = attachLinks(activation === "open", scheme, () => opening.abort());
  const reports = TelemetryGate.desktop(root, app.isPackaged, app.getVersion(), app.runningUnderARM64Translation,
    distributionId, () => app.isReady() ? net.isOnline() : undefined);
  if (reports) attachReportEvents(app, reports);
  const startup = armStartup(root, app.getVersion());
  const attachWindowState = createWindowState(root);
  const runtime = bootstrapDesktopShell(root, undefined, { reports, startup });
  let localDaemon: ReturnType<typeof createLocalAgentDaemonController> | null = null;
  if (!runtime.getState().boot.safeModeActive) {
    try {
      localDaemon = createLocalAgentDaemonController(root, runtime);
    } catch (error) {
      // Fail-open for Cloud Mode: Local Agent storage/daemon errors must never brick desktop launch.
      reports?.record("main.startup", error);
      console.error("[local-agent] Failed to initialize daemon; continuing in Cloud Mode.", error);
    }
  }
  const baseDispatch = runtime.dispatch.bind(runtime);
  runtime.dispatch = (input) => {
    const prev = runtime.getState().session;
    const effects = baseDispatch(input);
    const next = runtime.getState().session;
    if (
      localDaemon &&
      (prev.activeAccountId !== next.activeAccountId ||
        prev.phase !== next.phase ||
        input.type === "ACCOUNT_SWITCH" ||
        input.type === "SESSION_DRAIN_COMPLETE" ||
        input.type === "SESSION_HYDRATED")
    ) {
      localDaemon.notifySessionChanged();
    }
    return effects;
  };
  if (runtime.shellStore.openReport.quarantinedFromPath) app.once("ready", notifyDatabaseRecovery);
  // Multiple failed child processes still represent a single failed launch.
  let crashedBeforeGui = false;
  function recordStartupCrash(): void {
    if (crashedBeforeGui || runtime.getState().boot.guiReady) return;
    crashedBeforeGui = true;
    runtime.dispatch({ type: "BOOT_CRASH_BEFORE_GUI", monotonicNowMs: Math.round(performance.now()) });
  }
  app.on("child-process-gone", (_, details) => {
    reports?.record(processFault(details.type, details.reason));
    if (details.type === "GPU" && details.reason !== "clean-exit") recordStartupCrash();
  });
  app.once("quit", (_, code) => {
    reports?.finish(code === 0);
    if (code === 0 && !crashedBeforeGui && !runtime.getState().boot.guiReady) startup.restore();
  });
  const trackWindow = trackMainWindows(reports);
  let recovery = checkBackups(root);
  const safeMode = runtime.getState().boot.safeModeActive;
  let checkUpdateBackup = safeMode && app.isPackaged;
  app.setAppUserModelId(testBuild ? appId : runtime.manifest.appId);
  const forcedOff = safeMode || runtime.policy.disableHardwareAcceleration;
  if (forcedOff || !hardwareAccelerationEnabled()) app.disableHardwareAcceleration();
  fireAndLog(app.whenReady().then(async () => {
    if (await beforeStudio(runtime, opening.signal)) return;
    await openAccountWindows(root, runtime, createEditor);
  }).catch(async error => {
    reports?.record("main.startup", error);
    await reports?.finish(false);
    app.exit(1);
  }), "startup");
  function createEditor(profile: Electron.Session, login: (switchAccount?: boolean) => void, ready: () => boolean, opener?: BrowserWindow) {
    const win = new BrowserWindow({
      minWidth: 480, minHeight: 480,
      ...(cloud === "production" && windowChromeOptions(process.platform)),
      show: false, width: 1200, height: 800, title: testBuild ? displayName : runtime.manifest.productName,
      webPreferences: {
        session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
        navigateOnDragDrop: false, spellcheck: process.platform === "darwin",
      },
    });
    const launch = trackWindow(win);
    installStudioPermissions(win.webContents);
    const zh = chinese();
    const dismissLoading = attachWindowTheme(win, zh);
    attachWindowState(win, process.platform === "win32" ? opener : undefined);
    if (cloud === "production") attachWindowChrome(win, process.platform);
    win.webContents.on("render-process-gone", (_, details) => {
      if (details.reason !== "clean-exit") recordStartupCrash();
    });
    markCloudWindow(win, zh);
    if (checkUpdateBackup) win.once("show", () => {
      if (!checkUpdateBackup) return;
      checkUpdateBackup = false;
      const abort = new AbortController();
      win.once("closed", () => abort.abort());
      fireAndLog(locateUpdateBackup({
        platform: process.platform, arch: process.arch, version: app.getVersion(), execPath: process.execPath,
        dataRoot: root, team: runtime.manifest.signing.appleTeamId, identifier: appId,
      }, abort.signal).then(async backup => {
        if (!backup || abort.signal.aborted || !win.isEnabled() || runtime.getState().quit.phase !== "Idle") return;
        if (await confirmRevealBackup(win, backup.previous, zh, abort.signal) &&
            !abort.signal.aborted && win.isEnabled() && runtime.getState().quit.phase === "Idle") {
          shell.showItemInFolder(backup.path);
        }
      }).catch(() => {}), "update_recovery");
    });
    if (recovery) win.once("show", () => {
      const notice = recovery;
      if (!notice) return;
      recovery = undefined;
      const reveal = process.platform === "darwin" ? zh ? "在访达中显示" : "Show in Finder" :
        zh ? "显示文件夹" : "Show folder";
      void dialog.showMessageBox(win, {
        message: zh ? "上次操作留下了本机 Agent 配置备份" : "Local agent backups remain from an earlier operation",
        detail: (zh ? "备份可能含有密钥。请核对后手动删除不再需要的备份。" :
          "Backups may contain secrets. Review them and manually delete any you no longer need.") + "\n" + notice.directory,
        buttons: [zh ? "关闭" : "Close", reveal], defaultId: 0, cancelId: 0, noLink: true,
      }).then(({ response }) => {
        if (response === 1) shell.showItemInFolder(notice.directory);
        notice.acknowledge();
      }).catch(() => {});
    });
    attachContextMenu(win, zh, cloud === "production" ? runtime.manifest.storageOrigins : []);
    const jobs = cloud === "production" && !!bundledReportSource && !safeMode;
    localDaemon?.attachWindow(win, zh);
    installMenu(win, login, zh, [...supportMenu(win, zh, runtime), ...attachLocalAgents(win, zh, runtime, ready)],
      ready, [...cloudMenu(win, zh, selection), preferencesMenu(win, zh, forcedOff, reports, jobs)], runtime);
    const open = attachStudio(win, zh, () => {
      dismissLoading();
      login();
    }, safeMode, reports, launch, ready);
    win.once("ready-to-show", () => {
      // A recovery page can paint after the original renderer has crashed.
      if (crashedBeforeGui) return;
      runtime.dispatch({ type: "BOOT_GUI_HEALTHY", headless: false, monotonicNowMs: Math.round(performance.now()) });
    });
    bindActivation(runtime, win, ready);
    return { win, open };
  }
}
