import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { internalName } from "./next-identity.js";

type LoginHost = Pick<Electron.App, "isPackaged" | "isInApplicationsFolder" | "getLoginItemSettings" | "setLoginItemSettings">;

export function loginItem(host: LoginHost, platform: NodeJS.Platform, exe: string, local: string | undefined): {
  read(): { enabled: boolean; approval: boolean } | undefined;
  set(enabled: boolean): "install" | "approval" | "denied" | undefined;
  supported: boolean;
} {
  const mac = platform === "darwin";
  const supported = mac || platform === "win32";
  function installed(): boolean {
    if (!host.isPackaged) return false;
    if (mac) {
      // Electron also accepts arbitrary folders named Applications, including
      // a directory inside an extracted archive. Limit this to the install roots.
      const parent = posix.resolve(posix.dirname(exe), "../../..");
      return host.isInApplicationsFolder() &&
        ["/Applications", posix.join(homedir(), "Applications")].some(root => parent === root || parent.startsWith(root + "/"));
    }
    return !!local && win32.relative(win32.join(local, "Programs", internalName, internalName + ".exe"), exe) === "";
  }
  function read() {
    if (!supported) return;
    try {
      const state = host.getLoginItemSettings();
      // SMAppService registration alone does not grant approval. Windows
      // Startup Apps can similarly disable a registered Run entry.
      const enabled = mac ? state.status === "enabled" : state.executableWillLaunchAtLogin;
      return { enabled, approval: mac && state.status === "requires-approval" };
    } catch { return; }
  }
  function set(enabled: boolean): "install" | "approval" | "denied" | undefined {
    try {
      if (!supported) return "denied";
      if (enabled && !installed()) return "install";
      if (enabled && read()?.approval) return "approval";
      host.setLoginItemSettings({ openAtLogin: enabled });
      const actual = read();
      if (enabled && actual?.approval) return "approval";
      if (actual?.enabled !== enabled) return "denied";
    } catch { return "denied"; }
  }
  return { read, set, supported };
}
