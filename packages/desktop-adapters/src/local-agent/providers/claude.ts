import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { LocalAgentCliStatus, NormalizedAgentEvent } from "@open-design/bridge-contract";
import { findAgent, type Program } from "../../os-security/agent-cli.js";
import { applyProxyEnv, readLocalAgentEnv } from "../../os-security/local-agent-env.js";
import { redactSensitiveText } from "../../redaction/redact.js";

export interface ClaudeTurnRequest {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly prompt: string;
  readonly model?: string | undefined;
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

const DEFAULT_CLAUDE_MODELS = [
  { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
  { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
  { id: "default", label: "Claude CLI Default" },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
  const version = await runQuickVersion(program);
  return {
    id: "claude",
    label: "Claude Code",
    kind: "byoa-cli",
    installed: true,
    ...(version ? { version } : {}),
    authStatus: "ready",
    detail: `Local CLI ready (${program.file})`,
    models: [...DEFAULT_CLAUDE_MODELS],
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
  if (req.resumeThreadId) {
    cliArgs.push("--resume", req.resumeThreadId);
  }
  if (req.model && req.model !== "default") {
    cliArgs.push("--model", req.model);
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
              req.onEvent({
                type: "tool.started",
                sessionId: req.sessionId,
                turnId: req.turnId,
                messageId: req.messageId,
                callId,
                name: block.name,
                argsSummary: block.input ? redactSensitiveText(JSON.stringify(block.input).slice(0, 320)) : undefined,
                route: "local",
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
              summary = redactSensitiveText(block.content.slice(0, 400));
            } else if (Array.isArray(block.content)) {
              const joined = block.content
                .map((c) => (isRecord(c) && typeof c.text === "string" ? c.text : ""))
                .filter(Boolean)
                .join("\n");
              if (joined) summary = redactSensitiveText(joined.slice(0, 400));
            }
            req.onEvent({
              type: "tool.completed",
              sessionId: req.sessionId,
              turnId: req.turnId,
              messageId: req.messageId,
              callId,
              ok,
              ...(summary ? { summary } : {}),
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
