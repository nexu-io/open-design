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

const TABLE_HEADER_RE =
  /^\s*(\[\[?)\s*([A-Za-z0-9_-]+|"[^"]+"|'[^']+')((?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]+"|'[^']+'))*)\s*(\]\]?)\s*(?:#.*)?$/;

function unquoteTomlSegment(raw: string): string {
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1);
  }
  return raw;
}

function parseTomlTableRoot(line: string): string | null {
  const match = TABLE_HEADER_RE.exec(line);
  if (!match) return null;
  const open = match[1] ?? "";
  const firstRaw = match[2] ?? "";
  const rest = match[3] ?? "";
  const close = match[4] ?? "";
  if (open.length !== close.length) return null;
  const first = unquoteTomlSegment(firstRaw);
  // Avoid misclassifying single-element string array lines like `["foo"]` inside multi-line arrays.
  if (open.length === 1 && !rest && (firstRaw.startsWith('"') || firstRaw.startsWith("'")) && first !== "mcp_servers") {
    return null;
  }
  return first;
}

const STRIPPED_CODEX_TABLE_ROOTS = new Set([
  "mcp_servers",
  "plugins",
  "marketplaces",
  "skills",
  "desktop",
  "tui",
]);

/**
 * Builds an isolated Codex `config.toml` that inherits the user's provider, model,
 * custom base URL, profile, and catalog settings from `~/.codex/config.toml` (read-only),
 * enforces non-interactive `approval_policy = "never"`, strips desktop-only plugins,
 * notify hooks, and unrelated MCP servers (mirroring Claude Code's `--strict-mcp-config`),
 * and injects the scoped `[mcp_servers.opendesign]` local relay block.
 */
export function mergeCodexConfigToml(userConfigToml: string, relayUrl: string, relayNonce: string): string {
  const keptLines: string[] = [];
  let inTable = false;
  let skippingSection = false;
  let skippingTopLevelMultilineArray = false;

  for (const line of userConfigToml.split(/\r?\n/)) {
    const tableRoot = parseTomlTableRoot(line);
    if (tableRoot !== null) {
      inTable = true;
      skippingTopLevelMultilineArray = false;
      skippingSection = STRIPPED_CODEX_TABLE_ROOTS.has(tableRoot);
      if (!skippingSection) {
        keptLines.push(line);
      }
      continue;
    }
    if (skippingSection) {
      continue;
    }
    if (!inTable) {
      if (skippingTopLevelMultilineArray) {
        if (line.includes("]")) {
          skippingTopLevelMultilineArray = false;
        }
        continue;
      }
      const trimmed = line.trim();
      // Drop top-level approval_policy, notify hooks, and dotted mcp_servers.* keys; we emit fresh ones below.
      if (/^(?:approval_policy|notify)\s*=/.test(trimmed) || /^mcp_servers(?:\.|\s*=)/.test(trimmed)) {
        const afterEq = trimmed.slice(trimmed.indexOf("=") + 1);
        if (afterEq.includes("[") && !afterEq.includes("]")) {
          skippingTopLevelMultilineArray = true;
        }
        continue;
      }
    }
    keptLines.push(line);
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
