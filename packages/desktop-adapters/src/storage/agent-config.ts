import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { localWindowsPath } from "../os-security/agent-windows.js";
import { endpoint, type Agent } from "../os-security/agent-cli.js";

export type Status = "missing" | "connected" | "conflict";

// macOS /var and /tmp and managed dotfile directories may be aliases. Only
// accept a regular, unshared leaf. The desktop never rewrites this file.
export function readConfig(path: string): string | undefined {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return;
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > 16_777_216) throw Error("Unsafe configuration");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes: Buffer;
  try {
    const opened = fstatSync(fd);
    if (entry.dev !== opened.dev || entry.ino !== opened.ino || opened.nlink !== 1 ||
        opened.size !== entry.size || !opened.isFile()) throw Error("Configuration changed");
    bytes = readFileSync(fd);
  } finally { closeSync(fd); }
  const text = bytes.toString();
  if (!bytes.equals(Buffer.from(text))) throw Error("Invalid encoding");
  return text;
}

export function claudeStatus(text: string | undefined): Status {
  const root = JSON.parse(text ?? "{}");
  if (!root || typeof root !== "object" || Array.isArray(root)) throw Error("Invalid configuration");
  const servers = root.mcpServers;
  if (servers === undefined) return "missing";
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) throw Error("Invalid servers");
  if (!Object.hasOwn(servers, "opendesign")) return "missing";
  const item = servers.opendesign;
  return item?.type === "http" && item.url === endpoint ? "connected" : "conflict";
}

export function backupPath(dataRoot: string, agent: Agent): string {
  return join(dataRoot, "agent-backups", agent + "-" + randomUUID() + ".bak");
}

export function saveBackup(path: string, snapshot: string | undefined): () => void {
  if (snapshot === undefined) return () => {};
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw Error("Unsafe backup directory");
  if (process.platform === "win32") {
    // Set a private ACL on the empty file before writing any user data.
    const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    const options = { windowsHide: true, timeout: 3000, env: { SystemRoot: process.env.SystemRoot } };
    const sid = execFileSync(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"],
      { ...options, stdio: ["ignore", "pipe", "ignore"] }).toString().match(/S-1-\d+(?:-\d+)+/)?.[0];
    if (!sid) throw Error("Cannot protect backup");
    writeFileSync(path, "", { flag: "wx", mode: 0o600 });
    execFileSync(join(system, "icacls.exe"), [path, "/inheritance:r", "/grant:r", "*" + sid + ":F"],
      { ...options, stdio: "ignore" });
    if (readConfig(path) !== "") throw Error("Backup changed");
  }
  writeFileSync(path, snapshot, { flag: process.platform === "win32" ? "r+" : "wx", mode: 0o600, flush: true });
  return () => {
    if (readConfig(path) !== snapshot) throw Error("Backup changed");
    unlinkSync(path);
  };
}

export function prepareAgentDirectory(root: string, path: string): string {
  if (!isAbsolute(path) || path.startsWith("\\\\") || /[\r\n]/.test(path)) throw Error("Unsafe path");
  if (process.platform === "win32") {
    if (!localWindowsPath(path)) throw Error("Unsafe path");
    for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
      const entry = lstatSync(dir, { throwIfNoEntry: false });
      if (entry && !entry.isDirectory()) throw Error("Unsafe configuration directory");
    }
  }
  const cwd = join(root, "agent-run");
  mkdirSync(cwd, { mode: 0o700, recursive: true });
  return cwd;
}
