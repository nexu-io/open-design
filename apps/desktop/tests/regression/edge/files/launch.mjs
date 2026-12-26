import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { check } from "./probes.mjs";
export function expectedMarkers(mode) {
  if (mode === "switch") return ["PASS real Studio account menu switch"];
  const lines = mode === "login"
    ? ["503", "disconnect", "interrupted", "success", "replay", "state", "account", "workspace", "missing", "503", "interrupted", "timeout", "success"]
        .map(name => "PASS login " + name + " and closed callback listener")
    : mode === "save" ? ["new", "just-created", "existing", "changed", "during"].map(name => "PASS download " + name) : [];
  return [...lines, "PASS EDGE_OK"];
}
export function launch({ root, protect }, mode) {
  if (process.platform === "linux" && !process.env.DISPLAY) return { blocked: "Electron requires DISPLAY" };
  let binary;
  try {
    binary = createRequire(import.meta.url)("electron");
  } catch {
    return { blocked: "Electron binary missing" };
  }
  const account = mode === "switch";
  const script = account
    ? join(import.meta.dirname, "../../../account-switch-smoke.mjs")
    : join(import.meta.dirname, "electron.mjs");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(PATH|SystemRoot|WINDIR|ComSpec|PATHEXT|DISPLAY|XAUTHORITY|LD_LIBRARY_PATH|LANG|LC_ALL)$/i.test(k),
    ),
  );
  Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    XDG_CONFIG_HOME: root,
    XDG_CACHE_HOME: root,
    TEMP: join(root, "temp"),
    TMP: join(root, "temp"),
    TMPDIR: join(root, "temp"),
    OD_SMOKE_ROOT: root,
    OD_EDGE_PARENT: dirname(root),
  });
  protect(join(root, "unified-v1", "drafts", "other", "draft.txt"));
  const child = spawnSync(
    binary,
    [script, "--user-data-dir=" + join(root, "data"), "--disable-background-networking", mode],
    { env, timeout: 45000, killSignal: "SIGKILL", encoding: "utf8" },
  );
  const unavailable = child.stderr?.match(
    /No usable sandbox|SUID sandbox|Failed to move to new namespace|Missing X server|error while loading shared libraries/i,
  );
  if (unavailable) return { blocked: "Electron unavailable " + unavailable[0] };
  const marker = expectedMarkers(mode).join("\n");
  const detail =
    child.stderr?.match(/EDGE_ERROR [\w]+ \d+/)?.[0] ?? child.error?.code ?? child.signal ?? child.status;
  check(!child.error && !child.signal && child.status === 0 && child.stdout.split(/\r?\n/).filter(line => line.startsWith("PASS ")).join("\n") === marker, "Electron " + mode + " incomplete " + detail);
}
