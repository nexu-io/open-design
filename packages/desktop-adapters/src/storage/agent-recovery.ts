import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { backupInUse } from "./agent-change.js";
import type { Agent } from "../os-security/agent-cli.js";
import { readConfig } from "./agent-config.js";

export function agentPaths(): Record<Agent | "home", string> {
  const home = homedir();
  return {
    home,
    claude: join(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json"),
    codex: join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml"),
  };
}

const format = /^(claude|codex)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bak$/;

function regular(path: string): boolean {
  const file = lstatSync(path, { throwIfNoEntry: false });
  return !!file?.isFile() && file.nlink === 1;
}

function localAbsolute(path: string): boolean {
  return isAbsolute(path) && !path.startsWith("\\\\");
}

function copies(root: string): string[] {
  const dir = join(root, "agent-backups");
  try {
    // Match saveBackup for discovery. Only automatic deletion requires direct ancestors.
    if (!localAbsolute(dir) || !lstatSync(dir).isDirectory()) return [];
    return readdirSync(dir).filter(name => {
      const path = join(dir, name);
      try { return format.test(name) && !backupInUse(path) && regular(path); }
      catch { return false; }
    });
  } catch { return []; }
}

export function recoveryLocation(root: string, specific?: string): string | undefined {
  const directory = join(root, "agent-backups");
  const names = copies(root);
  if (specific) return names.some(name => join(directory, name) === specific) ? specific : undefined;
  if (names.length) return directory;
}

export function recoveryWarning(root: string, zh: boolean, specific?: string): string | undefined {
  const location = recoveryLocation(root, specific);
  if (location) return (zh ? "备份可能含有密钥。不再需要时请手动删除。" :
    "Backups may contain secrets. Delete them manually when no longer needed.") + "\n" + location;
}

// An alias anywhere in the path makes automatic deletion unsafe.
function direct(path: string): boolean {
  if (!localAbsolute(path)) return false;
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    if (!lstatSync(dir).isDirectory()) return false;
  }
  return true;
}

export function checkBackups(root: string, paths: Record<Agent, string> = agentPaths()): { directory: string; acknowledge(): void } | undefined {
  const directory = join(root, "agent-backups");
  const remaining = copies(root).filter(name => {
    const path = join(directory, name);
    const live = paths[name.startsWith("claude-") ? "claude" : "codex"];
    try {
      if (!direct(path) || !direct(live)) return true;
      const before = lstatSync(path);
      const snapshot = readConfig(path);
      if (snapshot === undefined || snapshot !== readConfig(live)) return true;
      const current = lstatSync(path);
      if (!current.isFile() || current.nlink !== 1 || before.dev !== current.dev || before.ino !== current.ino ||
          before.size !== current.size || before.ctimeMs !== current.ctimeMs) return true;
      unlinkSync(path);
      return false;
    } catch { return true; }
  });
  if (!remaining.length) return;
  // Persist only generated names, never file contents or configuration paths.
  const receipt = join(root, "agent-backups-seen.json");
  try {
    const seen: unknown = JSON.parse(readConfig(receipt) ?? "[]");
    if (Array.isArray(seen) && remaining.every(name => seen.includes(name))) return;
  } catch { /* An unreadable receipt cannot suppress a warning. */ }
  return {
    directory,
    acknowledge() {
      const temp = receipt + "." + randomUUID();
      writeFileSync(temp, JSON.stringify(remaining), { mode: 0o600, flag: "wx" });
      renameSync(temp, receipt);
    },
  };
}
