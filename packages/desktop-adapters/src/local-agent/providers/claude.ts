import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { redactSensitiveText, truncateRedacted } from "../../redaction/redact.js";

export interface ClaudeTurnRequest {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly prompt: string;
  readonly instructions?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoning?: string | undefined;
  readonly resumeThreadId?: string | undefined;
  readonly cwd: string;
  readonly relayUrl: string;
  readonly relayNonce: string;
  readonly signal: AbortSignal;
  readonly onEvent: (event: NormalizedAgentEvent) => void;
}

export interface ClaudeTurnResult {
  readonly providerThreadId?: string | undefined;
  readonly finalText: string;
}

const DEFAULT_CLAUDE_MODELS: readonly LocalAgentModelOption[] = [
  { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
  { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
  { id: "default", label: "Claude CLI Default" },
];

const VALID_MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+[\] -]{0,199}$/;
const VALID_REASONING_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/;
const CLAUDE_DISCOVERY_TIMEOUT_MS = 8_000;
const MAX_DISCOVERY_BYTES = 4 * 1024 * 1024;
const MAX_DISCOVERED_MODELS = 500;
const MAX_CLAUDE_JSONL_LINE_BYTES = 2 * 1024 * 1024;

export function classifyClaudeToolCategory(name: string): LocalAgentToolCategory {
  const lower = name.trim().toLowerCase();
  if (lower.startsWith("mcp__")) return "mcp";
  if (lower === "bash" || lower === "shell" || lower === "terminal" || lower.includes("command")) return "command";
  if (lower === "read" || lower === "view" || lower === "ls" || lower === "list_dir") return "file_read";
  if (lower === "write" || lower === "create_file" || lower === "write_file") return "file_write";
  if (lower === "edit" || lower === "multiedit" || lower === "notebookedit" || lower === "patch") return "file_edit";
  if (lower === "delete" || lower === "remove" || lower === "delete_file") return "file_delete";
  if (lower === "grep" || lower === "glob" || lower === "find" || lower.includes("search")) {
    if (lower.includes("web")) return "web";
    return "search";
  }
  if (lower === "webfetch" || lower === "websearch" || lower.startsWith("web_")) return "web";
  if (lower === "task" || lower === "agent" || lower === "subagent") return "agent";
  return "tool";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function claudeModelLabel(info: Record<string, unknown>, fallbackId: string): string {
  const display = typeof info.displayName === "string" ? info.displayName.trim() : "";
  const descHead = typeof info.description === "string" ? (info.description.split(" · ")[0]?.trim() ?? "") : "";
  if (display && descHead && descHead.toLowerCase().startsWith(display.toLowerCase()) && descHead.length <= 80) {
    return descHead;
  }
  if (display) return display;
  if (typeof info.resolvedModel === "string" && info.resolvedModel.trim()) {
    return info.resolvedModel.trim();
  }
  return fallbackId;
}

function extractClaudeReasoning(info: Record<string, unknown>): readonly string[] | undefined {
  if (info.supportsEffort === false || !Array.isArray(info.supportedEffortLevels)) {
    return undefined;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const level of info.supportedEffortLevels) {
    if (typeof level !== "string") continue;
    const clean = level.trim();
    if (!VALID_REASONING_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 16) break;
  }
  return out.length > 0 ? out : undefined;
}

export function parseClaudeInitModels(payload: unknown): {
  readonly models: readonly LocalAgentModelOption[];
  readonly version?: string | undefined;
} {
  if (!isRecord(payload)) return { models: [] };
  const rawList = Array.isArray(payload.models) ? payload.models : [];
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();
  const models: LocalAgentModelOption[] = [];

  for (const entry of rawList) {
    if (!isRecord(entry) || typeof entry.value !== "string") continue;
    const id = entry.value.trim();
    if (!id || id === "default" || !VALID_MODEL_ID_RE.test(id) || seenIds.has(id)) continue;
    seenIds.add(id);
    const baseLabel = claudeModelLabel(entry, id).slice(0, 180);
    const label = seenLabels.has(baseLabel) && baseLabel !== id ? `${baseLabel} (${id})`.slice(0, 180) : baseLabel;
    seenLabels.add(baseLabel);
    const reasoning = extractClaudeReasoning(entry);
    models.push({
      id,
      label,
      ...(reasoning ? { reasoning } : {}),
    });
    if (models.length >= MAX_DISCOVERED_MODELS) break;
  }

  const rawVersion = typeof payload.claude_code_version === "string" ? payload.claude_code_version.trim() : "";
  const versionMatch = rawVersion.match(/\b\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?\b/)?.[0];
  return {
    models,
    ...(versionMatch ? { version: `${versionMatch} (Claude Code)` } : {}),
  };
}

function buildCliEnv(program: Program): NodeJS.ProcessEnv {
  const snap = readLocalAgentEnv();
  const isWin = snap.platform === "win32";
  const basePath = isWin
    ? [dirname(program.file), join(snap.systemRoot, "System32")]
    : [dirname(program.file), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const env: NodeJS.ProcessEnv = {
    HOME: snap.home,
    PATH: [...basePath, ...(snap.path ? [snap.path] : [])].join(delimiter),
  };
  if (snap.user) env.USER = snap.user;
  if (snap.logname) env.LOGNAME = snap.logname;
  if (isWin && snap.username) env.USERNAME = snap.username;
  if (snap.claudeConfigDir) env.CLAUDE_CONFIG_DIR = snap.claudeConfigDir;
  if (snap.systemRoot) env.SystemRoot = snap.systemRoot;
  if (snap.userProfile) env.USERPROFILE = snap.userProfile;
  if (snap.localAppData) env.LOCALAPPDATA = snap.localAppData;
  if (snap.appData) env.APPDATA = snap.appData;
  if (snap.temp) env.TEMP = snap.temp;
  if (snap.tmp) env.TMP = snap.tmp;
  if (snap.tmpdir) env.TMPDIR = snap.tmpdir;
  if (snap.display) env.DISPLAY = snap.display;
  if (snap.waylandDisplay) env.WAYLAND_DISPLAY = snap.waylandDisplay;
  if (snap.xdgRuntimeDir) env.XDG_RUNTIME_DIR = snap.xdgRuntimeDir;
  if (snap.dbusSessionBusAddress) env.DBUS_SESSION_BUS_ADDRESS = snap.dbusSessionBusAddress;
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
      { env: buildCliEnv(program), timeout: 4000, windowsHide: true },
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

function discoverClaudeLiveModels(
  program: Program,
  env: NodeJS.ProcessEnv,
  timeoutMs = CLAUDE_DISCOVERY_TIMEOUT_MS,
): Promise<{ readonly models: readonly LocalAgentModelOption[]; readonly version?: string | undefined } | null> {
  const snap = readLocalAgentEnv();
  const isWin = snap.platform === "win32";
  const args = [
    ...(program.script ? [program.script] : []),
    "--print",
    "--output-format",
    "stream-json",
    "--input-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "user",
    "--settings",
    JSON.stringify({ disableAllHooks: true }),
    "--mcp-config",
    JSON.stringify({ mcpServers: {} }),
    "--no-session-persistence",
  ];

  return new Promise((resolve) => {
    let settled = false;
    let lineBuf = "";
    let totalBytes = 0;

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

    const finish = (
      result: { readonly models: readonly LocalAgentModelOption[]; readonly version?: string | undefined } | null,
    ): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killTree();
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    const handleLine = (line: string): void => {
      if (settled) return;
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // fail-open: skip non-JSON startup banners
        return;
      }
      if (!isRecord(parsed) || parsed.type !== "control_response" || !isRecord(parsed.response)) return;
      if (parsed.response.request_id !== "init-1") return;
      if (parsed.response.subtype !== "success") {
        finish(null);
        return;
      }
      finish(parseClaudeInitModels(parsed.response.response));
    };

    child.stdin?.on("error", () => {
      // fail-open: ignore EPIPE if child exits before reading initialize frame
    });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_DISCOVERY_BYTES) {
        finish(null);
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
      finish(null);
    });

    try {
      child.stdin?.write(
        `${JSON.stringify({ type: "control_request", request_id: "init-1", request: { subtype: "initialize" } })}\n`,
      );
    } catch {
      finish(null);
    }
  });
}

export async function probeClaudeCli(): Promise<LocalAgentCliStatus> {
  const snap = readLocalAgentEnv();
  const program = await findAgent("claude", snap.home);
  if (!program) {
    return {
      id: "claude",
      label: "Claude Code",
      kind: "byoa-cli",
      installed: false,
      authStatus: "not-installed",
      detail: "Install Claude Code CLI (`npm i -g @anthropic-ai/claude-code`) and sign in via terminal.",
      models: [...DEFAULT_CLAUDE_MODELS],
    };
  }
  const env = buildCliEnv(program);
  const discovered = await discoverClaudeLiveModels(program, env);
  const version = discovered?.version ?? (await runQuickVersion(program));
  const models = discovered && discovered.models.length > 0 ? discovered.models : DEFAULT_CLAUDE_MODELS;
  return {
    id: "claude",
    label: "Claude Code",
    kind: "byoa-cli",
    installed: true,
    ...(version ? { version } : {}),
    authStatus: "ready",
    detail: `Local CLI ready (${program.file})`,
    models: [...models],
  };
}

export async function runClaudeTurn(req: ClaudeTurnRequest): Promise<ClaudeTurnResult> {
  req.signal.throwIfAborted();
  const snap = readLocalAgentEnv();
  const program = await findAgent("claude", snap.home);
  if (!program) {
    throw new Error("Claude Code CLI is not installed on this machine");
  }

  const tempDir = await mkdtemp(join(tmpdir(), "od-claude-mcp-"));
  const mcpConfigPath = join(tempDir, "mcp-config.json");
  await writeFile(
    mcpConfigPath,
    JSON.stringify(
      {
        mcpServers: {
          opendesign: {
            type: "http",
            url: req.relayUrl,
            headers: {
              "X-Relay-Nonce": req.relayNonce,
            },
          },
        },
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  const cliArgs: string[] = [
    ...(program.script ? [program.script] : []),
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--mcp-config",
    mcpConfigPath,
    "--strict-mcp-config",
    "--allowedTools",
    "mcp__opendesign__*",
  ];
  if (req.instructions && req.instructions.trim().length > 0) {
    cliArgs.push("--append-system-prompt", req.instructions.trim());
  }
  if (req.resumeThreadId) {
    cliArgs.push("--resume", req.resumeThreadId);
  }
  if (req.model && req.model !== "default") {
    cliArgs.push("--model", req.model);
  }
  if (req.reasoning && req.reasoning !== "default" && VALID_REASONING_RE.test(req.reasoning)) {
    cliArgs.push("--effort", req.reasoning);
  }
  cliArgs.push("--", req.prompt);

  const env = buildCliEnv(program);
  const isWin = snap.platform === "win32";

  try {
    req.signal.throwIfAborted();
    return await new Promise<ClaudeTurnResult>((resolve, reject) => {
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
      let streamedText = "";
      let providerThreadId: string | undefined = req.resumeThreadId;
      let stopped = false;
      const skippedRelayCallIds = new Set<string>();
      const activeToolMeta = new Map<
        string,
        { readonly name: string; readonly category: LocalAgentToolCategory; readonly command?: string | undefined }
      >();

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
          // fail-open: skip non-JSON diagnostic lines from CLI stdout
          return;
        }
        if (!isRecord(parsed)) return;

        if (typeof parsed.session_id === "string" && parsed.session_id.trim()) {
          providerThreadId = parsed.session_id.trim();
        }

        const type = typeof parsed.type === "string" ? parsed.type : "";
        if (type === "stream_event" && isRecord(parsed.event)) {
          const ev = parsed.event;
          if (ev.type === "content_block_delta" && isRecord(ev.delta)) {
            if (ev.delta.type === "text_delta" && typeof ev.delta.text === "string") {
              streamedText += ev.delta.text;
              req.onEvent({
                type: "text.delta",
                sessionId: req.sessionId,
                turnId: req.turnId,
                messageId: req.messageId,
                delta: ev.delta.text,
              });
            } else if (ev.delta.type === "thinking_delta" && typeof ev.delta.thinking === "string") {
              req.onEvent({
                type: "reasoning.delta",
                sessionId: req.sessionId,
                turnId: req.turnId,
                messageId: req.messageId,
                delta: ev.delta.thinking,
              });
            }
          }
          return;
        }

        if (type === "assistant" && isRecord(parsed.message) && Array.isArray(parsed.message.content)) {
          for (const block of parsed.message.content) {
            if (!isRecord(block)) continue;
            if (block.type === "tool_use" && typeof block.name === "string") {
              const callId = typeof block.id === "string" ? block.id : `claude-tool-${randomUUID().slice(0, 8)}`;
              // LocalMcpRelayServer already emits richer tool.started/tool.completed with route & artifacts.
              if (block.name.startsWith("mcp__opendesign__")) {
                skippedRelayCallIds.add(callId);
                continue;
              }
              const category = classifyClaudeToolCategory(block.name);
              const rawCommand =
                category === "command" && isRecord(block.input) && typeof block.input.command === "string"
                  ? truncateRedacted(block.input.command, 760)
                  : undefined;
              activeToolMeta.set(callId, {
                name: block.name,
                category,
                ...(rawCommand ? { command: rawCommand } : {}),
              });
              req.onEvent({
                type: "tool.started",
                sessionId: req.sessionId,
                turnId: req.turnId,
                messageId: req.messageId,
                callId,
                name: block.name,
                category,
                ...(rawCommand ? { command: rawCommand } : {}),
                argsSummary: block.input ? truncateRedacted(JSON.stringify(block.input), 320) : undefined,
                route: "local",
                startedAtMs: Date.now(),
              });
            } else if (block.type === "text" && typeof block.text === "string" && streamedText.length === 0) {
              streamedText = block.text;
              req.onEvent({
                type: "text.delta",
                sessionId: req.sessionId,
                turnId: req.turnId,
                messageId: req.messageId,
                delta: block.text,
              });
            }
          }
          return;
        }

        if (type === "user" && isRecord(parsed.message) && Array.isArray(parsed.message.content)) {
          for (const block of parsed.message.content) {
            if (!isRecord(block) || block.type !== "tool_result") continue;
            const callId = typeof block.tool_use_id === "string" ? block.tool_use_id : "";
            if (!callId || skippedRelayCallIds.has(callId)) continue;
            const ok = block.is_error !== true;
            let summary: string | undefined;
            if (typeof block.content === "string") {
              summary = truncateRedacted(block.content, 400);
            } else if (Array.isArray(block.content)) {
              const joined = block.content
                .map((c) => (isRecord(c) && typeof c.text === "string" ? c.text : ""))
                .filter(Boolean)
                .join("\n");
              if (joined) summary = truncateRedacted(joined, 400);
            }
            const meta = activeToolMeta.get(callId);
            activeToolMeta.delete(callId);
            req.onEvent({
              type: "tool.completed",
              sessionId: req.sessionId,
              turnId: req.turnId,
              messageId: req.messageId,
              callId,
              ok,
              ...(meta ? { name: meta.name, category: meta.category, ...(meta.command ? { command: meta.command } : {}) } : {}),
              ...(summary ? { summary } : {}),
              route: "local",
              finishedAtMs: Date.now(),
            });
          }
          return;
        }

        if (type === "result" && typeof parsed.result === "string" && streamedText.length === 0) {
          streamedText = parsed.result;
          req.onEvent({
            type: "text.delta",
            sessionId: req.sessionId,
            turnId: req.turnId,
            messageId: req.messageId,
            delta: parsed.result,
          });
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
            if (lineBuf.length + rest.length > MAX_CLAUDE_JSONL_LINE_BYTES) {
              lineBuf = "";
              droppingOversizedLine = true;
              return;
            }
            lineBuf += rest;
            return;
          }
          if (lineBuf.length + nlIdx <= MAX_CLAUDE_JSONL_LINE_BYTES) {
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
        req.signal.removeEventListener("abort", onAbort);
        reject(new Error(redactSensitiveText(`Claude CLI process error: ${err.message}`)));
      });

      child.once("close", (code) => {
        req.signal.removeEventListener("abort", onAbort);
        if (lineBuf.trim()) handleLine(lineBuf);
        if (stopped || req.signal.aborted) {
          reject(new Error("Claude turn aborted"));
          return;
        }
        if (code !== 0) {
          const detail = redactSensitiveText(stderrText.trim().slice(0, 320)) || `exit code ${String(code)}`;
          reject(new Error(`Claude Code exited with error: ${detail}`));
          return;
        }
        resolve({ providerThreadId, finalText: streamedText });
      });
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
