import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, parse, sep } from "node:path";

export type Agent = "claude" | "codex";
export const endpoint: string = "https://apps.open-design.ai/mcp";

function check(path: string): void {
  let parent = parse(path).root;
  for (const name of path.slice(parent.length).split(sep)) {
    parent = join(parent, name);
    const entry = lstatSync(parent, { throwIfNoEntry: false });
    if (!entry) break;
    if (parent === path ? !entry.isFile() || entry.nlink !== 1 || entry.size > 16_777_216 : !entry.isDirectory())
      throw Error("Unsafe configuration");
  }
}

export function readConfig(path: string): string | undefined {
  check(path);
  if (!lstatSync(path, { throwIfNoEntry: false })) return;
  const bytes = readFileSync(path);
  const text = bytes.toString();
  if (!bytes.equals(Buffer.from(text))) throw Error("Invalid encoding");
  return text;
}

function replace(path: string, expected: string | undefined, next: string | undefined): void {
  if (readConfig(path) !== expected) throw Error("Configuration changed");
  if (next === undefined) { unlinkSync(path); return; }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID();
  writeFileSync(temp, next, { flag: "wx", mode: 0o600, flush: true });
  try {
    if (readConfig(path) !== expected) throw Error("Configuration changed");
    renameSync(temp, path);
  } catch (error) { unlinkSync(temp); throw error; }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid object");
  return value as Record<string, unknown>;
}

export function claudeStatus(text: string | undefined): "missing" | "connected" | "conflict" {
  const root = object(JSON.parse(text ?? "{}"));
  if (!Object.hasOwn(root, "mcpServers")) return "missing";
  const servers = object(root.mcpServers);
  if (!Object.hasOwn(servers, "opendesign")) return "missing";
  const item = object(servers.opendesign);
  return item.type === "http" && item.url === endpoint ? "connected" : "conflict";
}

// Insert at the opening brace. Never reserialize unrelated JSON or TOML.
export function connectedConfig(agent: Agent, before: string | undefined): string {
  if (agent === "codex") return (before ?? "") + (before ? "\n" : "") +
    '[mcp_servers.opendesign]\nurl = "' + endpoint + '"\n';
  const text = before ?? "{}";
  if (claudeStatus(text) !== "missing") throw Error("Already configured");
  const root = object(JSON.parse(text));
  let offset = text.indexOf("{") + 1;
  let entry = '"opendesign":' + JSON.stringify({ type: "http", url: endpoint });
  if (!Object.hasOwn(root, "mcpServers")) {
    entry = '"mcpServers":{' + entry + "}";
    if (Object.keys(root).length) entry += ",";
  } else {
    let depth = 0, found = false;
    for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}[\]]/g)) {
      const token = match[0];
      if (token === "{" || token === "[") depth++;
      else if (token === "}" || token === "]") depth--;
      else if (depth === 1 && JSON.parse(token) === "mcpServers") {
        const start = match.index + token.length;
        const open = /^\s*:\s*\{/.exec(text.slice(start));
        if (!open) continue;
        if (found) throw Error("Duplicate server map");
        found = true;
        offset = start + open[0].length;
      }
    }
    if (!found) throw Error("Missing server map");
    if (Object.keys(object(root.mcpServers)).length) entry += ",";
  }
  const after = text.slice(0, offset) + entry + text.slice(offset);
  if (claudeStatus(after) !== "connected") throw Error("Invalid edit");
  return after;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function configuration(agent: Agent, path: string, dataRoot: string): {
  backup: string; owned: boolean; present: boolean; before: string | undefined;
  install: () => () => void; restore: () => void;
} {
  const backup = join(dataRoot, "agent-backups", agent + ".json");
  const before = readConfig(path);
  if (before && Buffer.byteLength(before) > 2_000_000) throw Error("Oversized configuration");
  const saved = readConfig(backup);
  const record = saved === undefined ? undefined : object(JSON.parse(saved));
  const original = typeof record?.original === "string" ? record.original : undefined;
  const owned = !!record && record.file === hash(path) && before !== undefined &&
    record.digest === hash(before) && connectedConfig(agent, original) === before;
  function restore(): void {
    if (!owned || readConfig(backup) !== saved) throw Error("Unmanaged configuration");
    replace(path, before, original);
    replace(backup, saved, undefined);
  }
  function install(): () => void {
    if (saved !== undefined) throw Error("Backup exists");
    const after = connectedConfig(agent, before);
    const snapshot = JSON.stringify({ file: hash(path), original: before, digest: hash(after) });
    replace(backup, undefined, snapshot);
    try { replace(path, before, after); }
    catch (error) { replace(backup, snapshot, undefined); throw error; }
    return () => {
      replace(path, after, before);
      replace(backup, snapshot, undefined);
    };
  }
  return { backup, owned, present: !!record, before, install, restore };
}

// Claude initializes these fields even on a failed first login. Only undo
// initialization when all pre-existing values and the entire server map agree.
export function reconcileClaude(path: string, expected: string): void {
  const current = readConfig(path);
  if (current === expected) return;
  const actual = object(JSON.parse(current ?? ""));
  const prior = object(JSON.parse(expected));
  for (const key of ["firstStartTime", "firstStartVersion", "machineID", "seenNotifications",
    "hasResetAutoModeOptInForDefaultOffer", "migrationVersion", "userID"]) {
    if (!Object.hasOwn(prior, key)) delete actual[key];
  }
  if (JSON.stringify(prior) !== JSON.stringify(actual)) throw Error("Concurrent edit");
  replace(path, current, expected);
}
