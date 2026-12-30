import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { LocalAgentCliStatus, NormalizedAgentEvent } from "@open-design/bridge-contract";
import { findAgent, type Program } from "../../os-security/agent-cli.js";
import { applyProxyEnv, readLocalAgentEnv } from "../../os-security/local-agent-env.js";
import { redactSensitiveText } from "../../redaction/redact.js";

export interface CodexTurnRequest {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly prompt: string;
  readonly model?: string | undefined;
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

const DEFAULT_CODEX_MODELS = [
  { id: "gpt-5.3-codex", label: "GPT-5.3 Codex" },
  { id: "gpt-5", label: "GPT-5" },
  { id: "default", label: "Codex CLI Default" },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
]);

const STRIPPED_PROFILE_KEYS = new Set(["approval_policy", "notify"]);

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

function isStrippedTomlKey(tablePath: readonly string[], keyPath: readonly string[]): boolean {
  const first = keyPath[0];
  if (!first) return false;
  if (tablePath.length === 0) {
    if (keyPath.length === 1 && STRIPPED_PROFILE_KEYS.has(first)) return true;
    if (STRIPPED_CODEX_TABLE_ROOTS.has(first)) return true;
    if (first === "profiles") {
      if (keyPath.length === 1) return true;
      if (keyPath.length === 2) return true;
      const third = keyPath[2];
      return Boolean(third && (STRIPPED_PROFILE_KEYS.has(third) || STRIPPED_CODEX_TABLE_ROOTS.has(third)));
    }
    return false;
  }
  if (tablePath[0] === "profiles") {
    if (keyPath.length === 1 && STRIPPED_PROFILE_KEYS.has(first)) return true;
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
export function mergeCodexConfigToml(userConfigToml: string, relayUrl: string, relayNonce: string): string {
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
    const stripped = currentTableStripped || keyPath === null || isStrippedTomlKey(currentTable, keyPath);
    keepMultilineEntry = !stripped;
    if (!stripped) keptLines.push(line);
  }

  const trimmedBase = keptLines.join("\n").trim();
  const relayBlock = [
    "[mcp_servers.opendesign]",
    `url = ${escapeToml(relayUrl)}`,
    `http_headers = { "X-Relay-Nonce" = ${escapeToml(relayNonce)} }`,
  ].join("\n");

  const parts = ['approval_policy = "never"'];
  if (trimmedBase) parts.push(trimmedBase);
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
  const version = await runQuickVersion(program);
  return {
    id: "codex",
    label: "Codex CLI",
    kind: "byoa-cli",
    installed: true,
    ...(version ? { version } : {}),
    authStatus: "ready",
    detail: `Local CLI ready (${program.file})`,
    models: [...DEFAULT_CODEX_MODELS],
  };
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
  const configToml = mergeCodexConfigToml(userConfigToml, req.relayUrl, req.relayNonce);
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
        if (type === "item.completed" && isRecord(parsed.item)) {
          const item = parsed.item;
          if (item.type === "agent_message" && typeof item.text === "string") {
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
          } else if (item.type === "reasoning" && typeof item.text === "string") {
            req.onEvent({
              type: "reasoning.delta",
              sessionId: req.sessionId,
              turnId: req.turnId,
              messageId: req.messageId,
              delta: item.text,
            });
          } else if (item.type === "mcp_tool_call" && typeof item.tool === "string") {
            // LocalMcpRelayServer already emits richer tool.started/tool.completed with route & artifacts.
            if (isOpenDesignRelayTool(item, item.tool)) return;
            const callId = typeof item.id === "string" ? item.id : `codex-tool-${randomUUID().slice(0, 8)}`;
            req.onEvent({
              type: "tool.completed",
              sessionId: req.sessionId,
              turnId: req.turnId,
              messageId: req.messageId,
              callId,
              ok: item.status !== "failed",
              summary: typeof item.output === "string" ? item.output.slice(0, 400) : undefined,
              route: "local",
            });
          }
        } else if (type === "item.started" && isRecord(parsed.item)) {
          const item = parsed.item;
          if (item.type === "mcp_tool_call" && typeof item.tool === "string") {
            if (isOpenDesignRelayTool(item, item.tool)) return;
            const callId = typeof item.id === "string" ? item.id : `codex-tool-${randomUUID().slice(0, 8)}`;
            req.onEvent({
              type: "tool.started",
              sessionId: req.sessionId,
              turnId: req.turnId,
              messageId: req.messageId,
              callId,
              name: item.tool,
              route: "local",
            });
          }
        }
      };

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        lineBuf += chunk;
        let idx = lineBuf.indexOf("\n");
        while (idx !== -1) {
          handleLine(lineBuf.slice(0, idx));
          lineBuf = lineBuf.slice(idx + 1);
          idx = lineBuf.indexOf("\n");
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
