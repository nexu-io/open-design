import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type {
  LocalAgentCliStatus,
  LocalAgentModelOption,
  LocalAgentToolCategory,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";
import { findAgent, type Program } from "../../os-security/agent-cli.js";
import { applyProxyEnv, readLocalAgentEnv } from "../../os-security/local-agent-env.js";
import { redactSensitiveText } from "../../redaction/redact.js";

export interface CodexTurnRequest {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly prompt: string;
  readonly instructions?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoning?: string | undefined;
  readonly resumeThreadId?: string | undefined;
  readonly sessionHomeDir?: string | undefined;
  readonly cwd: string;
  readonly relayUrl: string;
  readonly relayNonce: string;
  readonly signal: AbortSignal;
  readonly onEvent: (event: NormalizedAgentEvent) => void;
}

export interface CodexTurnResult {
  readonly providerThreadId?: string | undefined;
  readonly finalText: string;
}

const DEFAULT_CODEX_MODELS: readonly LocalAgentModelOption[] = [
  { id: "gpt-5.3-codex", label: "GPT-5.3 Codex" },
  { id: "gpt-5", label: "GPT-5" },
  { id: "default", label: "Codex CLI Default" },
];

const VALID_MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+[\] -]{0,199}$/;
const VALID_REASONING_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/;
const CODEX_DISCOVERY_TIMEOUT_MS = 10_000;
const MAX_DISCOVERY_BYTES = 4 * 1024 * 1024;
const MAX_DISCOVERED_MODELS = 500;
const MAX_CODEX_JSONL_LINE_BYTES = 2 * 1024 * 1024;
const MAX_COMMAND_CHARS = 760;
const MAX_ARGS_SUMMARY_CHARS = 360;
const MAX_RESULT_SUMMARY_CHARS = 1100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function extractCodexReasoning(item: Record<string, unknown>): readonly string[] | undefined {
  let rawLevels: readonly unknown[] | undefined;
  if (Array.isArray(item.reasoning)) {
    rawLevels = item.reasoning;
  } else if (Array.isArray(item.supported_reasoning_levels)) {
    rawLevels = item.supported_reasoning_levels.map((entry) =>
      typeof entry === "string" ? entry : isRecord(entry) ? entry.effort : undefined,
    );
  } else if (Array.isArray(item.supportedReasoningEfforts)) {
    rawLevels = item.supportedReasoningEfforts.map((entry) =>
      typeof entry === "string"
        ? entry
        : isRecord(entry)
          ? (entry.reasoningEffort ?? entry.effort)
          : undefined,
    );
  }
  if (!rawLevels) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const level of rawLevels) {
    if (typeof level !== "string") continue;
    const clean = level.trim();
    if (!VALID_REASONING_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 16) break;
  }
  return out.length > 0 ? out : undefined;
}

export function parseCodexModelList(items: readonly unknown[]): readonly LocalAgentModelOption[] {
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();
  const models: LocalAgentModelOption[] = [];

  for (const entry of items) {
    if (!entry) continue;
    if (isRecord(entry) && (entry.visibility === "hide" || entry.hidden === true)) continue;
    const rawId =
      typeof entry === "string"
        ? entry
        : isRecord(entry)
          ? (entry.slug ?? entry.model ?? entry.modelId ?? entry.id ?? entry.value)
          : undefined;
    if (typeof rawId !== "string") continue;
    const id = rawId.trim();
    if (!id || id === "default" || !VALID_MODEL_ID_RE.test(id) || seenIds.has(id)) continue;
    seenIds.add(id);

    const rawTitle = isRecord(entry)
      ? (entry.display_name ?? entry.displayName ?? entry.name ?? entry.label)
      : undefined;
    const baseLabel = typeof rawTitle === "string" && rawTitle.trim() ? rawTitle.trim().slice(0, 180) : id;
    const label = seenLabels.has(baseLabel) && baseLabel !== id ? `${baseLabel} (${id})`.slice(0, 180) : baseLabel;
    seenLabels.add(baseLabel);
    const reasoning = isRecord(entry) ? extractCodexReasoning(entry) : undefined;
    models.push({
      id,
      label,
      ...(reasoning ? { reasoning } : {}),
    });
    if (models.length >= MAX_DISCOVERED_MODELS) break;
  }
  return models;
}

function escapeToml(value: string): string {
  return JSON.stringify(value);
}

const STRIPPED_CODEX_TABLE_ROOTS = new Set([
  "mcp_servers",
  "plugins",
  "marketplaces",
  "skills",
  "desktop",
  "tui",
  "features",
]);

const STRIPPED_PROFILE_KEYS = new Set(["approval_policy", "notify"]);

const ISOLATED_CODEX_FEATURES_BLOCK = [
  "[features]",
  "computer_use = false",
  "memories = false",
  "plugins = false",
  "apps = false",
  "browser_use = false",
  "browser_use_external = false",
  "browser_use_full_cdp_access = false",
  "in_app_browser = false",
  "in_app_local_automation = false",
  "view_image = true",
].join("\n");

interface TomlValueState {
  bracketDepth: number;
  braceDepth: number;
  tripleQuote: '"""' | "'''" | null;
}

function stripTomlInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}

function parseTomlSectionHeader(trimmed: string): string | null {
  if (!trimmed.startsWith("[")) return null;
  const noComment = stripTomlInlineComment(trimmed).trim();
  if (noComment.startsWith("[[") && noComment.endsWith("]]")) return noComment.slice(2, -2).trim();
  if (noComment.startsWith("[") && noComment.endsWith("]")) return noComment.slice(1, -1).trim();
  return null;
}

function parseTomlKeySegments(raw: string): string[] | null {
  const input = raw.trim();
  if (!input) return null;
  const segments: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i]!)) i += 1;
    if (i >= input.length) break;
    const ch = input[i];
    if (ch === '"') {
      let j = i + 1;
      let escaped = false;
      while (j < input.length) {
        if (escaped) escaped = false;
        else if (input[j] === "\\") escaped = true;
        else if (input[j] === '"') break;
        j += 1;
      }
      if (j >= input.length) return null;
      const rawQuoted = input.slice(i, j + 1);
      try {
        const decoded: unknown = JSON.parse(rawQuoted);
        segments.push(typeof decoded === "string" ? decoded : rawQuoted.slice(1, -1));
      } catch {
        segments.push(rawQuoted.slice(1, -1));
      }
      i = j + 1;
    } else if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) return null;
      segments.push(input.slice(i + 1, end));
      i = end + 1;
    } else {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_-]/.test(input[i]!)) i += 1;
      if (i === start) return null;
      segments.push(input.slice(start, i));
    }
    while (i < input.length && /\s/.test(input[i]!)) i += 1;
    if (i < input.length) {
      if (input[i] !== ".") return null;
      i += 1;
      while (i < input.length && /\s/.test(input[i]!)) i += 1;
      if (i >= input.length) return null;
    }
  }
  return segments.length > 0 ? segments : null;
}

function splitTomlKeyValue(trimmedLine: string): { keyRaw: string; rhs: string } | null {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < trimmedLine.length; i += 1) {
    const ch = trimmedLine[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === "#") return null;
    else if (ch === "=") {
      const keyRaw = trimmedLine.slice(0, i).trim();
      if (!keyRaw) return null;
      return { keyRaw, rhs: trimmedLine.slice(i + 1) };
    }
  }
  return null;
}

function updateTomlValueState(segment: string, state: TomlValueState): void {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < segment.length; i += 1) {
    if (state.tripleQuote) {
      if (segment.startsWith(state.tripleQuote, i)) {
        state.tripleQuote = null;
        i += 2;
      } else if (state.tripleQuote === '"""' && segment[i] === "\\") {
        i += 1;
      }
      continue;
    }
    const ch = segment[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (segment.startsWith('"""', i)) {
      state.tripleQuote = '"""';
      i += 2;
      continue;
    }
    if (segment.startsWith("'''", i)) {
      state.tripleQuote = "'''";
      i += 2;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === "#") break;
    else if (ch === "[") state.bracketDepth += 1;
    else if (ch === "]") state.bracketDepth = Math.max(0, state.bracketDepth - 1);
    else if (ch === "{") state.braceDepth += 1;
    else if (ch === "}") state.braceDepth = Math.max(0, state.braceDepth - 1);
  }
}

function isMultilineTomlValue(state: TomlValueState): boolean {
  return state.bracketDepth > 0 || state.braceDepth > 0 || state.tripleQuote !== null;
}

function isStrippedTomlTable(segments: readonly string[]): boolean {
  const first = segments[0];
  if (!first) return false;
  if (first === "profiles") {
    if (segments.length === 1) return true;
    const third = segments[2];
    return Boolean(third && (STRIPPED_PROFILE_KEYS.has(third) || STRIPPED_CODEX_TABLE_ROOTS.has(third)));
  }
  return STRIPPED_CODEX_TABLE_ROOTS.has(first);
}

function isStrippedTomlKey(
  tablePath: readonly string[],
  keyPath: readonly string[],
  options?: {
    readonly stripReasoningEffort?: boolean;
    readonly stripDeveloperInstructions?: boolean;
  },
): boolean {
  const first = keyPath[0];
  if (!first) return false;
  const isStrippedScalar = (key: string): boolean =>
    STRIPPED_PROFILE_KEYS.has(key) ||
    (options?.stripReasoningEffort === true && key === "model_reasoning_effort") ||
    (options?.stripDeveloperInstructions === true && key === "developer_instructions");
  if (tablePath.length === 0) {
    if (keyPath.length === 1 && isStrippedScalar(first)) return true;
    if (STRIPPED_CODEX_TABLE_ROOTS.has(first)) return true;
    if (first === "profiles") {
      if (keyPath.length === 1) return true;
      if (keyPath.length === 2) return true;
      const third = keyPath[2];
      return Boolean(third && (isStrippedScalar(third) || STRIPPED_CODEX_TABLE_ROOTS.has(third)));
    }
    return false;
  }
  if (tablePath[0] === "profiles") {
    if (keyPath.length === 1 && isStrippedScalar(first)) return true;
    return STRIPPED_CODEX_TABLE_ROOTS.has(first);
  }
  return false;
}

/**
 * Builds an isolated Codex `config.toml` that inherits the user's provider, model,
 * custom base URL, profile, and catalog settings from `~/.codex/config.toml` (read-only),
 * enforces non-interactive `approval_policy = "never"`, strips desktop-only plugins,
 * notify hooks, profile-level dangerous overrides, and unrelated MCP servers (mirroring
 * Claude Code's `--strict-mcp-config`), and injects the scoped
 * `[mcp_servers.opendesign]` local relay block.
 */
export function mergeCodexConfigToml(
  userConfigToml: string,
  relayUrl: string,
  relayNonce: string,
  options?: {
    readonly reasoningEffort?: string | undefined;
    readonly developerInstructions?: string | undefined;
  },
): string {
  const reasoningOverride =
    options?.reasoningEffort &&
    options.reasoningEffort !== "default" &&
    VALID_REASONING_RE.test(options.reasoningEffort)
      ? options.reasoningEffort
      : undefined;
  const developerInstructions = options?.developerInstructions?.trim() || undefined;
  const keptLines: string[] = [];
  let currentTable: string[] = [];
  let currentTableStripped = false;
  let keepMultilineEntry = false;
  const valueState: TomlValueState = { bracketDepth: 0, braceDepth: 0, tripleQuote: null };

  for (const line of userConfigToml.split(/\r?\n/)) {
    if (isMultilineTomlValue(valueState)) {
      updateTomlValueState(line, valueState);
      if (!currentTableStripped && keepMultilineEntry) keptLines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      if (!currentTableStripped) keptLines.push(line);
      continue;
    }
    const header = parseTomlSectionHeader(trimmed);
    if (header !== null) {
      const segments = parseTomlKeySegments(header);
      currentTable = segments ?? [];
      currentTableStripped = segments === null ? false : isStrippedTomlTable(segments);
      keepMultilineEntry = false;
      if (!currentTableStripped) keptLines.push(line);
      continue;
    }
    const kv = splitTomlKeyValue(trimmed);
    if (!kv) {
      if (!currentTableStripped) keptLines.push(line);
      continue;
    }
    updateTomlValueState(kv.rhs, valueState);
    const keyPath = parseTomlKeySegments(kv.keyRaw);
    const stripped =
      currentTableStripped ||
      keyPath === null ||
      isStrippedTomlKey(currentTable, keyPath, {
        stripReasoningEffort: Boolean(reasoningOverride),
        stripDeveloperInstructions: Boolean(developerInstructions),
      });
    keepMultilineEntry = !stripped;
    if (!stripped) keptLines.push(line);
  }

  const trimmedBase = keptLines.join("\n").trim();
  const relayBlock = [
    "[mcp_servers.opendesign]",
    `url = ${escapeToml(relayUrl)}`,
    `http_headers = { "X-Relay-Nonce" = ${escapeToml(relayNonce)} }`,
  ].join("\n");

  const headerLines = ['approval_policy = "never"'];
  if (reasoningOverride) {
    headerLines.push(`model_reasoning_effort = ${escapeToml(reasoningOverride)}`);
  }
  if (developerInstructions) {
    headerLines.push(`developer_instructions = ${escapeToml(developerInstructions)}`);
  }
  const parts = [headerLines.join("\n")];
  if (trimmedBase) parts.push(trimmedBase);
  parts.push(ISOLATED_CODEX_FEATURES_BLOCK);
  parts.push(relayBlock);
  return `${parts.join("\n\n")}\n`;
}

function buildCodexEnv(program: Program, isolatedCodexHome?: string): NodeJS.ProcessEnv {
  const snap = readLocalAgentEnv();
  const isWin = snap.platform === "win32";
  const basePath = isWin
    ? [dirname(program.file), join(snap.systemRoot, "System32")]
    : [dirname(program.file), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const env: NodeJS.ProcessEnv = {
    HOME: snap.home,
    PATH: [...basePath, ...(snap.path ? [snap.path] : [])].join(delimiter),
  };
  if (isolatedCodexHome) {
    env.CODEX_HOME = isolatedCodexHome;
  } else if (snap.codexHome) {
    env.CODEX_HOME = snap.codexHome;
  }
  if (snap.user) env.USER = snap.user;
  if (snap.logname) env.LOGNAME = snap.logname;
  if (isWin && snap.username) env.USERNAME = snap.username;
  if (snap.systemRoot) env.SystemRoot = snap.systemRoot;
  if (snap.userProfile) env.USERPROFILE = snap.userProfile;
  if (snap.localAppData) env.LOCALAPPDATA = snap.localAppData;
  if (snap.appData) env.APPDATA = snap.appData;
  if (snap.temp) env.TEMP = snap.temp;
  if (snap.tmp) env.TMP = snap.tmp;
  if (snap.tmpdir) env.TMPDIR = snap.tmpdir;
  if (snap.lang) env.LANG = snap.lang;
  applyProxyEnv(env, snap);
  if (!env.USER) {
    try {
      const info = userInfo();
      if (info.username) env.USER = info.username;
    } catch {
      // fail-open: leave USER unset when OS userInfo is unavailable
    }
  }
  return env;
}

function runQuickVersion(program: Program): Promise<string | undefined> {
  const args = [...(program.script ? [program.script] : []), "--version"];
  return new Promise((resolve) => {
    execFile(
      program.file,
      args,
      { env: buildCodexEnv(program), timeout: 4000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve(undefined);
          return;
        }
        const firstLine = stdout.trim().split(/\r?\n/)[0]?.trim();
        resolve(firstLine || undefined);
      },
    );
  });
}

function discoverCodexLiveModels(
  program: Program,
  env: NodeJS.ProcessEnv,
  timeoutMs = CODEX_DISCOVERY_TIMEOUT_MS,
): Promise<readonly LocalAgentModelOption[] | null> {
  const snap = readLocalAgentEnv();
  const isWin = snap.platform === "win32";
  const args = [...(program.script ? [program.script] : []), "app-server", "--listen", "stdio://"];

  return new Promise((resolve) => {
    let settled = false;
    let lineBuf = "";
    let totalBytes = 0;
    let pages = 0;
    let requestId = 1;
    const collected: unknown[] = [];

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(program.file, args, {
        env,
        windowsHide: true,
        shell: false,
        detached: !isWin,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      // fail-open: fall back to static defaults if CLI cannot spawn
      resolve(null);
      return;
    }

    const sendFrame = (payload: Record<string, unknown>): void => {
      if (settled) return;
      try {
        child.stdin?.write(`${JSON.stringify(payload)}\n`);
      } catch {
        // fail-open: child may have already closed stdin
      }
    };

    const killTree = (): void => {
      try {
        child.stdin?.end();
      } catch {
        // fail-open: ignore stdin close errors during teardown
      }
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      try {
        if (isWin) {
          execFile(
            join(snap.systemRoot, "System32", "taskkill.exe"),
            ["/PID", String(child.pid), "/T", "/F"],
            { windowsHide: true, timeout: 3000, env },
            () => {
              child.kill("SIGKILL");
            },
          );
        } else {
          process.kill(-child.pid, "SIGKILL");
        }
      } catch {
        child.kill("SIGKILL");
      }
    };

    const finish = (models: readonly LocalAgentModelOption[] | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killTree();
      resolve(models);
    };

    const timer = setTimeout(() => {
      finish(collected.length > 0 ? parseCodexModelList(collected) : null);
    }, timeoutMs);

    const handleLine = (line: string): void => {
      if (settled) return;
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // fail-open: ignore non-JSON diagnostic lines from app-server stdout
        return;
      }
      if (!isRecord(parsed)) return;

      if (typeof parsed.method === "string" && parsed.id !== undefined) {
        sendFrame({
          jsonrpc: "2.0",
          id: parsed.id,
          error: { code: -32601, message: "Discovery does not support client operations" },
        });
        return;
      }
      if (parsed.error !== undefined && parsed.id !== undefined) {
        finish(collected.length > 0 ? parseCodexModelList(collected) : null);
        return;
      }
      if (parsed.id === 1) {
        sendFrame({ jsonrpc: "2.0", method: "initialized" });
        requestId = 2;
        sendFrame({ jsonrpc: "2.0", id: requestId, method: "model/list", params: {} });
        return;
      }
      if (parsed.id === requestId && requestId >= 2) {
        const res = isRecord(parsed.result) ? parsed.result : {};
        const page = Array.isArray(res.data) ? res.data : Array.isArray(res.models) ? res.models : [];
        collected.push(...page);
        pages += 1;
        if (typeof res.nextCursor === "string" && res.nextCursor && pages < 10) {
          requestId += 1;
          sendFrame({
            jsonrpc: "2.0",
            id: requestId,
            method: "model/list",
            params: { cursor: res.nextCursor },
          });
        } else {
          finish(parseCodexModelList(collected));
        }
      }
    };

    child.stdin?.on("error", () => {
      // fail-open: ignore EPIPE if app-server exits early
    });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_DISCOVERY_BYTES) {
        finish(collected.length > 0 ? parseCodexModelList(collected) : null);
        return;
      }
      lineBuf += chunk;
      let idx = lineBuf.indexOf("\n");
      while (idx !== -1 && !settled) {
        handleLine(lineBuf.slice(0, idx));
        lineBuf = lineBuf.slice(idx + 1);
        idx = lineBuf.indexOf("\n");
      }
    });

    child.on("error", () => finish(null));
    child.once("close", () => {
      if (lineBuf.trim() && !settled) handleLine(lineBuf);
      finish(collected.length > 0 ? parseCodexModelList(collected) : null);
    });

    sendFrame({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "opendesign-desktop", version: "1" } },
    });
  });
}

export async function probeCodexCli(): Promise<LocalAgentCliStatus> {
  const snap = readLocalAgentEnv();
  const program = await findAgent("codex", snap.home);
  if (!program) {
    return {
      id: "codex",
      label: "Codex CLI",
      kind: "byoa-cli",
      installed: false,
      authStatus: "not-installed",
      detail: "Install Codex CLI (`npm i -g @openai/codex`) and run `codex login`.",
      models: [...DEFAULT_CODEX_MODELS],
    };
  }
  const env = buildCodexEnv(program);
  const [version, discovered] = await Promise.all([
    runQuickVersion(program),
    discoverCodexLiveModels(program, env),
  ]);
  const models = discovered && discovered.length > 0 ? discovered : DEFAULT_CODEX_MODELS;
  return {
    id: "codex",
    label: "Codex CLI",
    kind: "byoa-cli",
    installed: true,
    ...(version ? { version } : {}),
    authStatus: "ready",
    detail: `Local CLI ready (${program.file})`,
    models: [...models],
  };
}

function truncateRedacted(raw: string, maxChars: number): string {
  const redacted = redactSensitiveText(raw).trim();
  if (redacted.length <= maxChars) return redacted;
  return `${redacted.slice(0, Math.max(1, maxChars - 1))}…`;
}

function summarizeFileChanges(changes: readonly unknown[]): {
  readonly category: LocalAgentToolCategory;
  readonly name: string;
  readonly summary: string;
} {
  const entries: Array<{ readonly path: string; readonly kind: string }> = [];
  for (const raw of changes) {
    if (!isRecord(raw)) continue;
    const rawPath = typeof raw.path === "string" ? raw.path.trim() : "";
    const rawKind = typeof raw.kind === "string" ? raw.kind.trim().toLowerCase() : "update";
    if (rawPath) {
      entries.push({ path: redactSensitiveText(rawPath), kind: rawKind });
    }
  }
  const allDelete = entries.length > 0 && entries.every((e) => e.kind === "delete" || e.kind === "remove");
  const allAdd = entries.length > 0 && entries.every((e) => e.kind === "add" || e.kind === "create");
  const category: LocalAgentToolCategory = allDelete
    ? "file_delete"
    : allAdd
      ? "file_write"
      : "file_edit";
  const name = allDelete ? "delete_file" : allAdd ? "write_file" : "edit_file";
  const shown = entries.slice(0, 6).map((e) => `${e.kind} ${e.path}`);
  const extra = entries.length > 6 ? ` (+${String(entries.length - 6)} more)` : "";
  const summary = truncateRedacted(shown.length > 0 ? `${shown.join(", ")}${extra}` : "file_change", MAX_ARGS_SUMMARY_CHARS);
  return { category, name, summary };
}

export function parseCodexJsonlItem(
  eventType: "item.started" | "item.completed",
  item: Record<string, unknown>,
  ctx: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly messageId: string;
    readonly nowMs?: number | undefined;
  },
): NormalizedAgentEvent | null {
  const nowMs = ctx.nowMs ?? Date.now();
  const itemType = typeof item.type === "string" ? item.type : "";
  const status = typeof item.status === "string" ? item.status.toLowerCase() : "";

  if (itemType === "reasoning") {
    if (eventType === "item.completed" && typeof item.text === "string" && item.text.length > 0) {
      return {
        type: "reasoning.delta",
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        messageId: ctx.messageId,
        delta: item.text,
      };
    }
    return null;
  }

  if (itemType === "command_execution") {
    const callId = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `codex-cmd-${randomUUID().slice(0, 8)}`;
    const rawCommand = typeof item.command === "string" ? item.command : "";
    const command = rawCommand ? truncateRedacted(rawCommand, MAX_COMMAND_CHARS) : undefined;
    if (eventType === "item.started") {
      return {
        type: "tool.started",
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        messageId: ctx.messageId,
        callId,
        name: "bash",
        category: "command",
        ...(command ? { command, argsSummary: truncateRedacted(command, MAX_ARGS_SUMMARY_CHARS) } : {}),
        route: "local",
        startedAtMs: nowMs,
      };
    }
    const rawExitCode =
      typeof item.exit_code === "number" && Number.isFinite(item.exit_code)
        ? Math.trunc(item.exit_code)
        : undefined;
    const rawOutput =
      typeof item.aggregated_output === "string"
        ? item.aggregated_output
        : typeof item.output === "string"
          ? item.output
          : "";
    const summary = rawOutput ? truncateRedacted(rawOutput, MAX_RESULT_SUMMARY_CHARS) : undefined;
    const failedStatus = status === "failed" || status === "declined" || status === "cancelled" || status === "error";
    const ok = rawExitCode !== undefined ? rawExitCode === 0 && !failedStatus : !failedStatus;
    return {
      type: "tool.completed",
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      messageId: ctx.messageId,
      callId,
      ok,
      name: "bash",
      category: "command",
      ...(command ? { command } : {}),
      ...(rawExitCode !== undefined ? { exitCode: rawExitCode } : {}),
      ...(summary ? { summary } : {}),
      route: "local",
      finishedAtMs: nowMs,
    };
  }

  if (itemType === "file_change") {
    const callId = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `codex-file-${randomUUID().slice(0, 8)}`;
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const { category, name, summary } = summarizeFileChanges(changes);
    if (eventType === "item.started") {
      return {
        type: "tool.started",
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        messageId: ctx.messageId,
        callId,
        name,
        category,
        argsSummary: summary,
        route: "local",
        startedAtMs: nowMs,
      };
    }
    const ok = status !== "failed" && status !== "declined" && status !== "error";
    return {
      type: "tool.completed",
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      messageId: ctx.messageId,
      callId,
      ok,
      name,
      category,
      summary,
      route: "local",
      finishedAtMs: nowMs,
    };
  }

  if (itemType === "web_search") {
    const callId = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `codex-web-${randomUUID().slice(0, 8)}`;
    const rawQuery = typeof item.query === "string" ? item.query : "";
    const query = rawQuery ? truncateRedacted(rawQuery, MAX_ARGS_SUMMARY_CHARS) : undefined;
    if (eventType === "item.started") {
      return {
        type: "tool.started",
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        messageId: ctx.messageId,
        callId,
        name: "web_search",
        category: "web",
        ...(query ? { argsSummary: query } : {}),
        route: "local",
        startedAtMs: nowMs,
      };
    }
    const rawResult =
      typeof item.output === "string"
        ? item.output
        : rawQuery;
    const summary = rawResult ? truncateRedacted(rawResult, MAX_RESULT_SUMMARY_CHARS) : undefined;
    return {
      type: "tool.completed",
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      messageId: ctx.messageId,
      callId,
      ok: status !== "failed" && status !== "error",
      name: "web_search",
      category: "web",
      ...(summary ? { summary } : {}),
      route: "local",
      finishedAtMs: nowMs,
    };
  }

  if (itemType === "mcp_tool_call" && typeof item.tool === "string") {
    // LocalMcpRelayServer already emits richer tool.started/tool.completed with route & artifacts.
    if (isOpenDesignRelayTool(item, item.tool)) return null;
    const callId = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `codex-tool-${randomUUID().slice(0, 8)}`;
    if (eventType === "item.started") {
      const rawArgs = item.arguments !== undefined ? JSON.stringify(item.arguments) : "";
      const argsSummary = rawArgs ? truncateRedacted(rawArgs, MAX_ARGS_SUMMARY_CHARS) : undefined;
      return {
        type: "tool.started",
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        messageId: ctx.messageId,
        callId,
        name: item.tool,
        category: "mcp",
        ...(argsSummary ? { argsSummary } : {}),
        route: "local",
        startedAtMs: nowMs,
      };
    }
    const rawOut = typeof item.output === "string" ? item.output : typeof item.result === "string" ? item.result : "";
    const summary = rawOut ? truncateRedacted(rawOut, MAX_RESULT_SUMMARY_CHARS) : undefined;
    return {
      type: "tool.completed",
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      messageId: ctx.messageId,
      callId,
      ok: status !== "failed" && status !== "error",
      name: item.tool,
      category: "mcp",
      ...(summary ? { summary } : {}),
      route: "local",
      finishedAtMs: nowMs,
    };
  }

  return null;
}

function isOpenDesignRelayTool(item: Record<string, unknown>, toolName: string): boolean {
  if (typeof item.server === "string" && item.server.toLowerCase() === "opendesign") return true;
  return (
    toolName === "opendesign_byok_media_generate" ||
    toolName.startsWith("opendesign_") ||
    toolName.startsWith("openmotion_") ||
    toolName === "get_balance_and_plans" ||
    toolName === "create_topup_checkout"
  );
}

export async function runCodexTurn(req: CodexTurnRequest): Promise<CodexTurnResult> {
  req.signal.throwIfAborted();
  const snap = readLocalAgentEnv();
  const program = await findAgent("codex", snap.home);
  if (!program) {
    throw new Error("Codex CLI is not installed on this machine");
  }

  // Use a persistent per-session isolated CODEX_HOME (when provided) so `codex exec resume`
  // retains thread history across turns without ever mutating ~/.codex/config.toml.
  const isPersistentHome = Boolean(req.sessionHomeDir);
  const isolatedHome = req.sessionHomeDir ?? (await mkdtemp(join(tmpdir(), "od-codex-home-")));
  if (isPersistentHome) {
    await mkdir(isolatedHome, { recursive: true, mode: 0o700 });
  }
  const userCodexHome = snap.codexHome || join(snap.home, ".codex");
  const isolatedAuthPath = join(isolatedHome, "auth.json");
  // Remove any leftover copied auth.json first so `codex logout` never silently reuses stale credentials.
  await rm(isolatedAuthPath, { force: true });
  await copyFile(join(userCodexHome, "auth.json"), isolatedAuthPath)
    .then(() => chmod(isolatedAuthPath, 0o600))
    .catch(() => {
      // fail-open: auth.json may live in OS Keychain instead of disk or user may have signed out
      return undefined;
    });

  const userConfigToml = await readFile(join(userCodexHome, "config.toml"), "utf8").catch(() => {
    // fail-open: fresh Codex installs may not have a ~/.codex/config.toml yet
    return "";
  });
  const configTomlPath = join(isolatedHome, "config.toml");
  const configToml = mergeCodexConfigToml(userConfigToml, req.relayUrl, req.relayNonce, {
    reasoningEffort: req.reasoning,
    developerInstructions: req.instructions,
  });
  await writeFile(configTomlPath, configToml, { mode: 0o600 });

  const cliArgs: string[] = [
    ...(program.script ? [program.script] : []),
    "exec",
    ...(req.resumeThreadId ? ["resume", req.resumeThreadId] : []),
    "--json",
    "--skip-git-repo-check",
    ...(req.model && req.model !== "default" ? ["--model", req.model] : []),
    "--",
    req.prompt,
  ];

  const env = buildCodexEnv(program, isolatedHome);
  const isWin = snap.platform === "win32";

  try {
    req.signal.throwIfAborted();
    return await new Promise<CodexTurnResult>((resolve, reject) => {
      const child = spawn(program.file, cliArgs, {
        cwd: req.cwd,
        env,
        windowsHide: true,
        shell: false,
        detached: !isWin,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let lineBuf = "";
      let stderrText = "";
      let finalText = "";
      let providerThreadId: string | undefined = req.resumeThreadId;
      let stopped = false;
      let settled = false;
      let turnCompleted = false;
      let postTurnGraceTimer: ReturnType<typeof setTimeout> | null = null;

      const clearPostTurnGrace = (): void => {
        if (postTurnGraceTimer) {
          clearTimeout(postTurnGraceTimer);
          postTurnGraceTimer = null;
        }
      };

      const killTree = (): void => {
        stopped = true;
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
        try {
          if (isWin) {
            execFile(
              join(snap.systemRoot, "System32", "taskkill.exe"),
              ["/PID", String(child.pid), "/T", "/F"],
              { windowsHide: true, timeout: 3000, env },
              () => {
                // fail-open: fallback to direct kill if taskkill fails
                child.kill("SIGKILL");
              },
            );
          } else {
            process.kill(-child.pid, "SIGKILL");
          }
        } catch {
          // fail-open: fallback to child.kill when process group kill fails
          child.kill("SIGKILL");
        }
      };

      const onAbort = (): void => killTree();
      req.signal.addEventListener("abort", onAbort, { once: true });
      if (req.signal.aborted) {
        killTree();
      }

      const handleLine = (line: string): void => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          // fail-open: ignore plain stdout log lines outside JSONL frames
          return;
        }
        if (!isRecord(parsed)) return;

        const type = typeof parsed.type === "string" ? parsed.type : "";
        if (type === "thread.started" && typeof parsed.thread_id === "string") {
          providerThreadId = parsed.thread_id;
          return;
        }
        if (type === "turn.completed") {
          turnCompleted = true;
          clearPostTurnGrace();
          // Give Codex a brief window to flush session state & DELETE /mcp before exiting naturally;
          // if background telemetry stalls process exit, resolve cleanly without timing out the UI.
          postTurnGraceTimer = setTimeout(() => {
            if (settled) return;
            settled = true;
            req.signal.removeEventListener("abort", onAbort);
            killTree();
            resolve({ providerThreadId, finalText });
          }, 3000);
          return;
        }
        if ((type === "item.completed" || type === "item.started") && isRecord(parsed.item)) {
          const item = parsed.item;
          if (type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") {
            let delta: string;
            if (!finalText) {
              finalText = item.text;
              delta = item.text;
            } else if (item.text.startsWith(finalText)) {
              delta = item.text.slice(finalText.length);
              finalText = item.text;
            } else {
              delta = `\n\n${item.text}`;
              finalText = `${finalText}${delta}`;
            }
            if (delta) {
              req.onEvent({
                type: "text.delta",
                sessionId: req.sessionId,
                turnId: req.turnId,
                messageId: req.messageId,
                delta,
              });
            }
            return;
          }
          const normalized = parseCodexJsonlItem(type, item, {
            sessionId: req.sessionId,
            turnId: req.turnId,
            messageId: req.messageId,
          });
          if (normalized) {
            req.onEvent(normalized);
          }
        }
      };

      let droppingOversizedLine = false;
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        let rest = chunk;
        while (rest.length > 0) {
          if (droppingOversizedLine) {
            const nlIdx = rest.indexOf("\n");
            if (nlIdx === -1) return;
            droppingOversizedLine = false;
            rest = rest.slice(nlIdx + 1);
            continue;
          }
          const nlIdx = rest.indexOf("\n");
          if (nlIdx === -1) {
            if (lineBuf.length + rest.length > MAX_CODEX_JSONL_LINE_BYTES) {
              lineBuf = "";
              droppingOversizedLine = true;
              return;
            }
            lineBuf += rest;
            return;
          }
          const segLen = lineBuf.length + nlIdx;
          if (segLen <= MAX_CODEX_JSONL_LINE_BYTES) {
            handleLine(lineBuf + rest.slice(0, nlIdx));
          }
          lineBuf = "";
          rest = rest.slice(nlIdx + 1);
        }
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (stderrText.length < 8192) stderrText += chunk;
      });

      child.on("error", (err) => {
        clearPostTurnGrace();
        req.signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        reject(new Error(redactSensitiveText(`Codex CLI process error: ${err.message}`)));
      });

      child.once("close", (code) => {
        clearPostTurnGrace();
        req.signal.removeEventListener("abort", onAbort);
        if (lineBuf.trim()) handleLine(lineBuf);
        if (settled) return;
        settled = true;
        if (stopped || req.signal.aborted) {
          if (turnCompleted) {
            resolve({ providerThreadId, finalText });
            return;
          }
          reject(new Error("Codex turn aborted"));
          return;
        }
        if (code !== 0) {
          const detail = redactSensitiveText(stderrText.trim().slice(0, 320)) || `exit code ${String(code)}`;
          reject(new Error(`Codex CLI exited with error: ${detail}`));
          return;
        }
        resolve({ providerThreadId, finalText });
      });
    });
  } finally {
    if (isPersistentHome) {
      // Remove per-turn nonce config and copied plaintext auth.json while keeping session thread state for `codex exec resume`.
      await Promise.all([rm(configTomlPath, { force: true }), rm(isolatedAuthPath, { force: true })]);
    } else {
      await rm(isolatedHome, { recursive: true, force: true });
    }
  }
}
