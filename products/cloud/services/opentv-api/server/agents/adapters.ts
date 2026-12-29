import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { codexBearer, turnHeaders } from '../local-auth.ts';
import { buildExternalAgentEnv } from './environment.ts';
import type { ChildProcess } from 'node:child_process';
import { spawnManaged as spawn, stopChild } from '../child-processes.ts';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { AgentExecutionMode } from '../../../../packages/opentv-shared/types.ts';
import { DEFAULT_MCP_TOOL_TIMEOUT_SEC } from '../mcp/hosts.ts';
import type {
  AgentApproval,
  AgentFileOperation,
  AgentMessagePhase,
  AgentPermissionMode,
  AgentPlanEntry,
  AgentToolEvent,
  AgentTurnActivity,
  AgentUsage,
} from '../../../../packages/opentv-shared/agent-types.ts';
import {
  classifyAgentErrorCode,
  buildUnifiedDiffPreview,
  CANVAS_EDIT_DECLINED,
  classifyAgentTool,
  describeAgentApproval,
  countUnifiedDiffStats,
  matchSupportedReasoning,
  normalizeOpenTvToolName,
} from '../../../../packages/opentv-shared/agent-utils.ts';
import { adoptAgentProcess, agentInvocation, resolveCliBinary, type BuiltinAgentDef } from './discovery.ts';
import { buildDshHeadlessArgs, parseDshOutputLine } from './dsh-recovery.ts';

const STALE_SESSION_RE =
  /(?:thread|session|conversation|rollout).*(?:not found|missing|does not exist|expired|invalid|unknown)|(?:no conversation found|no session found|could not resume|failed to resume|cannot resume|could not load|failed to load|cannot load|unknown session|session expired)/i;

export class AcpBootstrapError extends Error {
  constructor(cause: Error) {
    super(cause.message, { cause });
    this.name = 'AcpBootstrapError';
  }
}

export interface AdapterLiveHandle {
  steer?: (text: string) => Promise<void>;
}

export type ProviderAdapterCallbacks = {
  onThreadId: (threadId: string) => Promise<void> | void;
  onModelResolved?: (modelId: string) => Promise<void> | void;
  onStaleResume?: () => Promise<void> | void;
  onReady?: (handle: AdapterLiveHandle) => void;
  onStatus: (
    phase: AgentTurnActivity['phase'],
    label?: string,
    activeToolName?: string,
  ) => Promise<void> | void;
  onReasoningDelta: (id: string, delta: string) => Promise<void> | void;
  onReasoningComplete: (id: string, text: string, durationMs?: number) => Promise<void> | void;
  onMessageDelta: (id: string, delta: string, phase?: AgentMessagePhase) => Promise<void> | void;
  onMessageComplete: (id: string, text: string, phase?: AgentMessagePhase) => Promise<void> | void;
  onToolStarted: (ev: AgentToolEvent) => Promise<void> | void;
  onToolUpdated: (ev: AgentToolEvent) => Promise<void> | void;
  onToolFinished: (ev: AgentToolEvent, rawResult?: unknown, toolArgs?: Record<string, unknown>) => Promise<void> | void;
  onPlanUpdate: (entries: AgentPlanEntry[]) => Promise<void> | void;
  onUsageUpdate: (usage: AgentUsage) => Promise<void> | void;
  onApprovalRequest: (
    kind: AgentApproval['kind'],
    title: string,
    detail: string,
    meta?: { target?: string; summary?: string; tool?: string; stepIndex?: number; stepTotal?: number },
  ) => Promise<boolean>;
};

export interface AcpMcpServerEntry {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

export const ACP_PROMPT_IDLE_TIMEOUT_MS = 10 * 60_000;
export const ACP_PROMPT_MAX_TIMEOUT_MS = 30 * 60_000;

function redactDiagnostic(text: string): string {
  return text
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|key-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b/gi, '[redacted]')
    .trim();
}

function agentExitError(message: string, code?: number | null, signal?: NodeJS.Signals | null): Error {
  return Object.assign(new Error(message), {
    ...(typeof code === 'number' && Number.isSafeInteger(code) && code !== 0 ? { exitCode: code } : {}),
    ...(typeof signal === 'string' && signal ? { exitSignal: signal } : {}),
  });
}

function previewText(value: unknown, max = 2400): string | undefined {
  if (value === undefined || value === null) return undefined;
  try {
    const str = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    if (!str.trim()) return undefined;
    return str.length > max ? `${str.slice(0, max)}\n…` : str;
  } catch {
    return String(value).slice(0, max);
  }
}

function normalizeUsage(raw: any): AgentUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
  const inputTokens = num(raw.inputTokens ?? raw.input_tokens);
  const cachedInputTokens = num(
    raw.cachedInputTokens ?? raw.cached_input_tokens ?? raw.cacheReadInputTokens ?? raw.cache_read_input_tokens,
  );
  const outputTokens = num(raw.outputTokens ?? raw.output_tokens);
  const reasoningOutputTokens = num(raw.reasoningOutputTokens ?? raw.reasoning_output_tokens);
  const thoughtTokens = num(raw.thoughtTokens ?? raw.thought_tokens ?? reasoningOutputTokens);
  const totalTokens = num(raw.totalTokens ?? raw.total_tokens ?? raw.used);
  if (
    inputTokens === undefined &&
    cachedInputTokens === undefined &&
    outputTokens === undefined &&
    reasoningOutputTokens === undefined &&
    thoughtTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(reasoningOutputTokens !== undefined ? { reasoningOutputTokens } : {}),
    ...(thoughtTokens !== undefined ? { thoughtTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

function normalizeMessagePhase(raw: unknown): AgentMessagePhase | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'commentary' || v === 'final_answer' || v === 'final') {
    return v === 'final' ? 'final_answer' : (v as AgentMessagePhase);
  }
  return undefined;
}

function summarizeToolResult(toolName: string, raw: unknown, ok: boolean): string | undefined {
  if (!ok) {
    if (raw && typeof raw === 'object' && typeof (raw as any).error === 'string') {
      return (raw as any).error.slice(0, 180);
    }
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim().slice(0, 180);
    }
    return undefined;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, any>;
    if (typeof obj.summary === 'string' && obj.summary.trim()) return obj.summary.trim().slice(0, 180);
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim().slice(0, 180);
    if (typeof obj.nodeId === 'string') return `节点 ${obj.nodeId}`;
    if (typeof obj.jobId === 'string') return `任务 ${obj.jobId}`;
    if (typeof obj.path === 'string') return obj.path;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const first = raw.trim().split('\n')[0];
    return first.length > 160 ? `${first.slice(0, 159)}…` : first;
  }
  return undefined;
}

function normalizeIncomingTool(
  rawToolName: string,
  rawArgs: Record<string, unknown>,
): { toolName: string; args: Record<string, unknown> } {
  let cleanName = String(rawToolName || 'tool').trim();
  if (cleanName.startsWith('mcp__')) {
    const parts = cleanName.split('__');
    if (parts.length >= 3) {
      cleanName = parts.slice(2).join('__');
    }
  }
  if (!cleanName) cleanName = 'tool';
  if (cleanName === 'call_mcp_tool') {
    const innerTool =
      typeof rawArgs.ToolName === 'string'
        ? rawArgs.ToolName
        : typeof rawArgs.toolName === 'string'
          ? rawArgs.toolName
          : '';
    const innerArgsRaw = rawArgs.Arguments ?? rawArgs.arguments;
    let innerArgs: Record<string, unknown> = {};
    if (typeof innerArgsRaw === 'string') {
      try {
        const parsed = JSON.parse(innerArgsRaw);
        if (parsed && typeof parsed === 'object') innerArgs = parsed as Record<string, unknown>;
      } catch {
        innerArgs = rawArgs;
      }
    } else if (innerArgsRaw && typeof innerArgsRaw === 'object') {
      innerArgs = innerArgsRaw as Record<string, unknown>;
    }
    if (innerTool) {
      return { toolName: normalizeOpenTvToolName(innerTool), args: innerArgs };
    }
  }
  return { toolName: normalizeOpenTvToolName(cleanName), args: rawArgs };
}

function buildToolEventFromClassified(
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
  classified: ReturnType<typeof classifyAgentTool>,
  startedAt: number,
  extra?: Partial<AgentToolEvent>,
): AgentToolEvent {
  return {
    callId,
    tool: toolName,
    label: classified.label,
    status: 'running',
    category: classified.category,
    ...(classified.command ? { command: classified.command } : {}),
    ...(classified.fileOp ? { fileOp: classified.fileOp } : {}),
    ...(classified.files ? { files: classified.files } : {}),
    ...(classified.nodeId ? { nodeId: classified.nodeId } : {}),
    ...(classified.summary ? { summary: classified.summary } : {}),
    inputPreview: previewText(args, 1800),
    startedAt,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// 1. CODEX ADAPTER (App-Server JSON-RPC + Exec JSON fallback)
// ---------------------------------------------------------------------------

// Only canvas edits in the bound project. Execution and project management stay outside this flow.
const codexCanvasEdits = new Set([
  'opentv_create_canvas', 'opentv_instantiate_template',
  'opentv_batch_build_workflow', 'opentv_add_node', 'opentv_update_node', 'opentv_delete_node',
  'opentv_connect_nodes', 'opentv_disconnect_nodes', 'opentv_import_asset', 'opentv_stage_update',
]);

// Avoid merging an HTTP turn URL into a user's persistent stdio configuration.
function codexMcpArgs(url: string | undefined, isPlan: boolean): string[] {
  if (!url || isPlan) return [];
  return [
    ...codexBearer(url),
    '-c', `mcp_servers.opentv_session.url=${JSON.stringify(url)}`,
    '-c', `mcp_servers.opentv_session.tool_timeout_sec=${DEFAULT_MCP_TOOL_TIMEOUT_SEC}`,
  ];
}

function codexNeedsLogin(message: unknown): boolean {
  return typeof message === 'string' && (
    classifyAgentErrorCode(message) === 'AUTH_ERROR' ||
    /\b(?:not signed in|run [`'"]?codex login|token (?:has )?expired)\b/i.test(message)
  );
}

const CODEX_LOGIN_REQUIRED = 'Codex is not logged in. Run codex login in your terminal.';

export async function runCodexTurnAdapter(opts: {
  bin: string;
  cwd: string;
  prompt: string;
  instructions?: string;
  model?: string;
  reasoning?: string;
  threadId?: string;
  mode?: AgentExecutionMode;
  permissionMode: AgentPermissionMode;
  mcpUrl?: string;
  localImagePaths?: string[];
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  let appServerStartedTurn = false;
  try {
    await runCodexAppServerTurn(opts, () => {
      appServerStartedTurn = true;
    });
  } catch (error) {
    if (opts.signal.aborted || appServerStartedTurn) {
      throw error;
    }
    if (error instanceof Error && codexNeedsLogin(error.message)) throw new Error(CODEX_LOGIN_REQUIRED);
    // Fallback cleanly to `codex exec --json` if app-server fails before turn begins
    await runCodexExecJsonTurn(opts);
  }
}

async function runCodexAppServerTurn(
  opts: {
    bin: string;
    cwd: string;
    prompt: string;
    instructions?: string;
    model?: string;
    reasoning?: string;
    threadId?: string;
    mode?: AgentExecutionMode;
    permissionMode: AgentPermissionMode;
    mcpUrl?: string;
    localImagePaths?: string[];
    signal: AbortSignal;
    callbacks: ProviderAdapterCallbacks;
  },
  onTurnStarted: () => void,
): Promise<void> {
  const isPlan = opts.mode === 'plan';
  const mcpArgs = codexMcpArgs(opts.mcpUrl, isPlan);
  const command = await agentInvocation(opts.bin, ['app-server', ...mcpArgs], { allowShell: true });
  await opts.callbacks.onStatus('connecting', 'Codex');

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl && !isPlan ? opts.mcpUrl : undefined, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );

    let settled = false;
    let stderr = '';
    let reqCounter = 1;
    let activeThreadId = opts.threadId;
    let activeTurnId: string | undefined;
    const pending = new Map<
      number,
      { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
    >();
    const reasoningStartedAt = new Map<string, number>();
    const messagePhases = new Map<string, AgentMessagePhase>();
    const toolMeta = new Map<string, { startedAt: number; event: AgentToolEvent; args: Record<string, unknown> }>();
    const toolOutputs = new Map<string, string>();
    let lastPhase: AgentTurnActivity['phase'] | null = null;
    const emitPhase = async (
      phase: AgentTurnActivity['phase'],
      label?: string,
      activeToolName?: string,
    ): Promise<void> => {
      lastPhase = phase;
      await opts.callbacks.onStatus(phase, label, activeToolName);
    };

    const cleanup = () => {
      opts.signal.removeEventListener('abort', onAbort);
      for (const entry of pending.values()) clearTimeout(entry.timer);
      pending.clear();
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const sendRaw = (payload: Record<string, unknown>) => {
      if (child.killed || !child.stdin.writable) return;
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    };

    const request = (method: string, params: Record<string, unknown>, timeoutMs = 45_000): Promise<any> => {
      return new Promise((res, rej) => {
        const id = reqCounter++;
        const timer = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`Codex request ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve: res, reject: rej, timer });
        sendRaw({ jsonrpc: '2.0', id, method, params });
      });
    };

    const onAbort = () => {
      if (activeThreadId && activeTurnId) {
        sendRaw({
          jsonrpc: '2.0',
          id: reqCounter++,
          method: 'turn/interrupt',
          params: { threadId: activeThreadId, turnId: activeTurnId },
        });
      }
      fail(new Error('Agent conversation stopped'));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let queue: Promise<unknown> = Promise.resolve();

    const handleNotification = async (msg: any) => {
      const { method, params: p = {}, id } = msg;

      // Codex asks for MCP consent via an empty form, separate from command/file approvals.
      const meta = p?._meta;
      if (
        id !== undefined && method === 'mcpServer/elicitation/request' &&
        opts.mcpUrl && !isPlan && opts.permissionMode === 'on-request' &&
        p?.serverName === 'opentv_session' && p.mode === 'form' &&
        p.requestedSchema?.type === 'object' && !Object.keys(p.requestedSchema.properties ?? {}).length &&
        meta?.codex_approval_kind === 'mcp_tool_call' &&
        codexCanvasEdits.has(meta.tool_name)
      ) {
        const tool = meta.tool_name;
        const detail = previewText(meta.tool_params) ?? tool;
        const { heading } = describeAgentApproval({ kind: 'tool', tool, title: tool, detail }, false);
        const accepted = await opts.callbacks.onApprovalRequest('tool', heading, detail, { tool });
        sendRaw({ jsonrpc: '2.0', id, result: accepted ? { action: 'accept', content: {} } : { action: 'decline' } });
        return;
      }

      if (id !== undefined && (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval')) {
        const kind: AgentApproval['kind'] = method.includes('commandExecution') ? 'command' : 'file';
        if (opts.permissionMode === 'auto') {
          sendRaw({ jsonrpc: '2.0', id, result: { decision: 'accept' } });
          return;
        }
        const detailText =
          typeof p.command === 'string'
            ? p.command
            : Array.isArray(p.changes)
              ? p.changes.map((c: any) => c?.path).filter(Boolean).join(', ')
              : JSON.stringify(p, null, 2);
        const accepted = await opts.callbacks.onApprovalRequest(
          kind,
          kind === 'command' ? '需要确认执行命令' : '需要确认修改文件',
          detailText,
        );
        sendRaw({ jsonrpc: '2.0', id, result: { decision: accepted ? 'accept' : 'decline' } });
        return;
      }

      if (id !== undefined) {
        sendRaw({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported host request' } });
        return;
      }

      if (method === 'turn/started') {
        activeTurnId = typeof p.turn?.id === 'string' ? p.turn.id : activeTurnId;
        await emitPhase('thinking');
        return;
      }

      if (method === 'thread/tokenUsage/updated') {
        const usage = normalizeUsage(p.tokenUsage?.last ?? p.tokenUsage?.total);
        if (usage) await opts.callbacks.onUsageUpdate(usage);
        return;
      }

      if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        const itemId = String(p.itemId || p.id || 'reasoning');
        const msgId = `reasoning:${itemId}`;
        if (!reasoningStartedAt.has(msgId)) reasoningStartedAt.set(msgId, Date.now());
        if (lastPhase !== 'thinking') await emitPhase('thinking');
        await opts.callbacks.onReasoningDelta(msgId, String(p.delta ?? ''));
        return;
      }

      if (method === 'item/started' && p.item) {
        const item = p.item;
        const itemId = String(item.id || randomUUID());
        if (item.type === 'agentMessage') {
          const phase = normalizeMessagePhase(item.phase);
          if (phase) messagePhases.set(itemId, phase);
        } else if (item.type === 'reasoning') {
          const msgId = `reasoning:${itemId}`;
          if (!reasoningStartedAt.has(msgId)) reasoningStartedAt.set(msgId, Date.now());
          await emitPhase('thinking');
        } else if (
          item.type === 'commandExecution' ||
          item.type === 'fileChange' ||
          item.type === 'mcpToolCall' ||
          item.type === 'webSearch'
        ) {
          const rawMcpTool = item.type === 'mcpToolCall' && item.tool ? String(item.tool) : '';
          const args: Record<string, unknown> =
            item.type === 'commandExecution'
              ? { command: item.command, description: item.description }
              : item.type === 'mcpToolCall'
                ? item.arguments && typeof item.arguments === 'object'
                  ? (item.arguments as Record<string, unknown>)
                  : {}
                : item.type === 'webSearch'
                  ? { query: item.query }
                  : { changes: item.changes };
          const { toolName, args: normArgs } = normalizeIncomingTool(rawMcpTool || String(item.type), args);
          const classified = classifyAgentTool(toolName, normArgs);
          const startedAt = Date.now();
          const ev = buildToolEventFromClassified(itemId, toolName, normArgs, classified, startedAt);
          toolMeta.set(itemId, { startedAt, event: ev, args: normArgs });
          await emitPhase('tool', ev.label, ev.tool);
          await opts.callbacks.onToolStarted(ev);
        }
        return;
      }

      if (method === 'item/commandExecution/outputDelta' && typeof p.delta === 'string') {
        const itemId = String(p.itemId || p.id || '');
        if (itemId) {
          const prev = toolOutputs.get(itemId) ?? '';
          toolOutputs.set(itemId, (prev + p.delta).slice(-4096));
        }
        return;
      }

      if (method === 'item/agentMessage/delta') {
        const itemId = String(p.itemId || 'msg-1');
        const delta = typeof p.delta === 'string' ? p.delta : '';
        if (delta) {
          if (lastPhase !== 'streaming') await emitPhase('streaming');
          await opts.callbacks.onMessageDelta(itemId, delta, messagePhases.get(itemId));
        }
        return;
      }

      if (method === 'item/completed' && p.item) {
        const item = p.item;
        const itemId = String(item.id || randomUUID());
        if (item.type === 'agentMessage') {
          const phase = normalizeMessagePhase(item.phase) ?? messagePhases.get(itemId);
          messagePhases.delete(itemId);
          await opts.callbacks.onMessageComplete(itemId, String(item.text ?? ''), phase);
        } else if (item.type === 'reasoning') {
          const msgId = `reasoning:${itemId}`;
          const started = reasoningStartedAt.get(msgId) ?? Date.now();
          reasoningStartedAt.delete(msgId);
          const summaryParts = Array.isArray(item.summary)
            ? item.summary.map((s: any) => String(s?.text ?? s ?? '')).filter(Boolean)
            : [];
          const contentParts = Array.isArray(item.content)
            ? item.content.map((c: any) => String(c?.text ?? c ?? '')).filter(Boolean)
            : [];
          const fullText = [item.text, ...summaryParts, ...contentParts].filter(Boolean).join('\n').trim();
          if (fullText) {
            await opts.callbacks.onReasoningComplete(msgId, fullText, Math.max(0, Date.now() - started));
          }
        } else if (item.type === 'commandExecution') {
          const prev = toolMeta.get(itemId);
          const out = item.aggregatedOutput ?? item.stdout ?? item.stderr ?? toolOutputs.get(itemId) ?? '';
          toolOutputs.delete(itemId);
          const startedAt = prev?.startedAt ?? Date.now();
          const finishedAt = Date.now();
          const ok =
            item.status !== 'failed' &&
            item.status !== 'declined' &&
            (typeof item.exitCode !== 'number' || item.exitCode === 0);
          const commandStr = typeof item.command === 'string' ? item.command : prev?.event.command;
          const classified = classifyAgentTool('commandExecution', { command: commandStr });
          const ev: AgentToolEvent = {
            ...(prev?.event ?? buildToolEventFromClassified(itemId, 'commandExecution', { command: commandStr }, classified, startedAt)),
            status: ok ? 'completed' : 'failed',
            ...(commandStr ? { command: commandStr, summary: classified.summary ?? commandStr } : {}),
            ...(typeof item.exitCode === 'number' ? { exitCode: item.exitCode } : {}),
            ...(out ? { outputPreview: previewText(out, 2400) } : {}),
            startedAt,
            finishedAt,
            durationMs: typeof item.durationMs === 'number' ? item.durationMs : Math.max(0, finishedAt - startedAt),
          };
          await opts.callbacks.onToolFinished(ev, out, prev?.args ?? { command: commandStr });
        } else if (item.type === 'fileChange') {
          const prev = toolMeta.get(itemId);
          const startedAt = prev?.startedAt ?? Date.now();
          const finishedAt = Date.now();
          const ok = item.status !== 'failed' && item.status !== 'declined';
          const files: AgentFileOperation[] = Array.isArray(item.changes)
            ? item.changes
                .filter((c: any) => c && typeof c.path === 'string')
                .map((c: any) => {
                  const kindStr = String(c.kind || 'update').toLowerCase();
                  const action: AgentFileOperation['action'] =
                    kindStr.includes('add') || kindStr.includes('create')
                      ? 'create'
                      : kindStr.includes('del') || kindStr.includes('remove')
                        ? 'delete'
                        : 'edit';
                  const diffStr = typeof c.diff === 'string' ? c.diff : '';
                  const stats = diffStr ? countUnifiedDiffStats(diffStr) : undefined;
                  return {
                    action,
                    path: String(c.path),
                    ...(stats ? { addedLines: stats.addedLines, removedLines: stats.removedLines } : {}),
                    ...(diffStr ? { diffPreview: diffStr.slice(0, 4000) } : {}),
                  };
                })
            : [];
          const fileOp = files[0];
          const classified = classifyAgentTool('fileChange', { changes: files });
          const ev: AgentToolEvent = {
            callId: itemId,
            tool: 'fileChange',
            label: classified.label,
            status: ok ? 'completed' : 'failed',
            category: 'file_edit',
            ...(fileOp ? { fileOp } : {}),
            ...(files.length ? { files } : {}),
            summary: files.length === 1 ? files[0].path : files.length > 1 ? `${files.length} 个文件` : classified.summary,
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt - startedAt),
          };
          await opts.callbacks.onToolFinished(ev, item.changes, prev?.args ?? { changes: files });
        } else if (item.type === 'mcpToolCall' || item.type === 'webSearch') {
          const prev = toolMeta.get(itemId);
          const startedAt = prev?.startedAt ?? Date.now();
          const finishedAt = Date.now();
          const ok = item.status !== 'failed' && !item.error;
          const rawResult = item.result ?? item.error ?? item.output;
          const baseEv = prev?.event ?? {
            callId: itemId,
            tool: item.tool ? String(item.tool) : String(item.type),
            label: item.tool ? String(item.tool) : 'Web Search',
            status: 'running' as const,
            category: item.type === 'webSearch' ? ('web' as const) : ('mcp' as const),
            startedAt,
          };
          const ev: AgentToolEvent = {
            ...baseEv,
            status: ok ? 'completed' : 'failed',
            summary: item.server === 'opentv_session' && codexCanvasEdits.has(item.tool) &&
              item.error?.message === 'user rejected MCP tool call'
              ? CANVAS_EDIT_DECLINED
              : summarizeToolResult(baseEv.tool, rawResult, ok) ?? baseEv.summary,
            outputPreview: previewText(rawResult, 2400),
            finishedAt,
            durationMs: typeof item.durationMs === 'number' ? item.durationMs : Math.max(0, finishedAt - startedAt),
          };
          await opts.callbacks.onToolFinished(ev, rawResult, prev?.args);
        }
        await emitPhase('thinking');
        return;
      }

      if (method === 'turn/plan/updated' && Array.isArray(p.plan)) {
        const entries: AgentPlanEntry[] = p.plan.map((item: any) => ({
          content: String(item.step || item.content || ''),
          status:
            item.status === 'completed' || item.status === 'inProgress' || item.status === 'in_progress'
              ? item.status === 'completed'
                ? 'completed'
                : 'in_progress'
              : 'pending',
        }));
        await opts.callbacks.onPlanUpdate(entries);
        return;
      }

      if (method === 'turn/completed') {
        const turnErr = p.turn?.error?.message || (typeof p.error === 'string' ? p.error : undefined);
        if (turnErr || p.turn?.status === 'failed') {
          fail(new Error(codexNeedsLogin(turnErr) ? CODEX_LOGIN_REQUIRED : turnErr || 'Codex turn failed'));
          return;
        }
        finish();
      }
    };

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: any;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.id !== undefined && !msg.method && pending.has(msg.id)) {
        const entry = pending.get(msg.id)!;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(typeof msg.error.message === 'string' ? msg.error.message : JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
        return;
      }
      queue = queue
        .then(() => handleNotification(msg))
        .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
    });

    child.once('error', (err) => fail(err));
    child.once('close', (code, exitSignal) => {
      void queue.then(() => {
        if (settled) return;
        const msg = stderr ? redactDiagnostic(stderr.split('\n').filter(Boolean).slice(-3).join(' ')) : '';
        fail(agentExitError(msg || `Codex app-server exited (${code ?? 'signal'})`, code, exitSignal));
      });
    });

    void (async () => {
      await emitPhase('connecting', '正在启动 Codex 服务…');
      await request('initialize', {
        clientInfo: { name: 'opentv_studio', title: `${BRAND.displayName} Studio`, version: '1.0.0' },
        capabilities: { experimentalApi: true },
      });

      await emitPhase('connecting', opts.threadId ? '正在恢复历史会话上下文…' : '正在建立会话与画布工具连接…');
      let threadResult: any;
      let resumedOk = false;
      if (opts.threadId) {
        try {
          threadResult = await request('thread/resume', {
            threadId: opts.threadId,
            cwd: opts.cwd,
            approvalPolicy: isPlan ? 'never' : opts.permissionMode === 'auto' ? 'never' : 'on-request',
            sandbox: isPlan ? 'read-only' : opts.permissionMode === 'auto' ? 'danger-full-access' : 'workspace-write',
            ...(opts.model && opts.model !== 'default' ? { model: opts.model } : {}),
            ...(opts.instructions ? { developerInstructions: opts.instructions } : {}),
          });
          resumedOk = true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (STALE_SESSION_RE.test(msg)) {
            await opts.callbacks.onStaleResume?.();
          }
        }
      }

      if (!resumedOk) {
        threadResult = await request('thread/start', {
          cwd: opts.cwd,
          approvalPolicy: isPlan ? 'never' : opts.permissionMode === 'auto' ? 'never' : 'on-request',
          sandbox: isPlan ? 'read-only' : opts.permissionMode === 'auto' ? 'danger-full-access' : 'workspace-write',
          ...(opts.model && opts.model !== 'default' ? { model: opts.model } : {}),
          ...(opts.instructions ? { developerInstructions: opts.instructions } : {}),
        });
      }

      const nextThreadId = threadResult?.thread?.id || opts.threadId;
      if (typeof nextThreadId === 'string' && nextThreadId) {
        activeThreadId = nextThreadId;
        await opts.callbacks.onThreadId(nextThreadId);
      }

      opts.callbacks.onReady?.({
        steer: async (steerText: string) => {
          if (!activeThreadId || !activeTurnId || settled) {
            throw new Error('Codex turn is not active for steering');
          }
          await request('turn/steer', {
            threadId: activeThreadId,
            expectedTurnId: activeTurnId,
            input: [{ type: 'text', text: steerText }],
          });
        },
      });

      await emitPhase('connecting', '正在向模型发送请求…');
      onTurnStarted();
      const turnInput: Array<{ type: 'text'; text: string } | { type: 'localImage'; path: string }> = [
        { type: 'text', text: opts.prompt },
        ...(opts.localImagePaths ?? []).map((imagePath) => ({
          type: 'localImage' as const,
          path: imagePath,
        })),
      ];
      const startParams: Record<string, unknown> = {
        threadId: activeThreadId,
        input: turnInput,
      };
      if (opts.model && opts.model !== 'default') startParams.model = opts.model;
      if (opts.reasoning && opts.reasoning !== 'default') startParams.effort = opts.reasoning;
      const turnRes = await request('turn/start', startParams, 60_000);
      if (typeof turnRes?.turn?.id === 'string') {
        activeTurnId = turnRes.turn.id;
      }
    })().catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
  });
}

async function runCodexExecJsonTurn(opts: {
  bin: string;
  cwd: string;
  prompt: string;
  instructions?: string;
  model?: string;
  reasoning?: string;
  threadId?: string;
  mode?: AgentExecutionMode;
  permissionMode: AgentPermissionMode;
  mcpUrl?: string;
  localImagePaths?: string[];
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  const isPlan = opts.mode === 'plan';
  const fullPrompt = opts.instructions ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
  const mcpArgs = codexMcpArgs(opts.mcpUrl, isPlan);
  const effortArgs =
    opts.reasoning && opts.reasoning !== 'default'
      ? ['-c', `model_reasoning_effort=${JSON.stringify(opts.reasoning)}`]
      : [];
  const sandboxFlags = isPlan
    ? ['-s', 'read-only', '-c', 'approval_policy="never"']
    : opts.permissionMode === 'auto'
      ? ['--dangerously-bypass-approvals-and-sandbox']
      : ['--full-auto'];
  const execArgs = opts.threadId
    ? [
        'exec',
        'resume',
        '--json',
        '--skip-git-repo-check',
        ...(isPlan
          ? ['-s', 'read-only', '-c', 'approval_policy="never"']
          : opts.permissionMode === 'auto'
            ? ['--dangerously-bypass-approvals-and-sandbox']
            : []),
        ...(opts.model && opts.model !== 'default' ? ['--model', opts.model] : []),
        ...effortArgs,
        ...mcpArgs,
        opts.threadId,
        '-',
      ]
    : [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--cd',
        opts.cwd,
        ...sandboxFlags,
        ...(opts.model && opts.model !== 'default' ? ['--model', opts.model] : []),
        ...effortArgs,
        ...mcpArgs,
        ...(opts.localImagePaths ?? []).flatMap((p) => ['--image', p]),
        '-',
      ];

  const command = await agentInvocation(opts.bin, execArgs, { allowShell: true });
  await opts.callbacks.onStatus('connecting', 'Codex');

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl && !isPlan ? opts.mcpUrl : undefined, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );
    let settled = false;
    let stderr = '';
    let turnFailed = false;
    let loginRequired = false;
    const msgId = randomUUID();
    let finalText = '';
    const toolStartedAt = new Map<string, number>();

    const onAbort = () => {
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        reject(new Error('Agent conversation stopped'));
      }
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => {
      stderr = (stderr + c).slice(-8000);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let queue: Promise<unknown> = Promise.resolve();

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      let ev: any;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }
      queue = queue.then(async () => {
        // Only protocol failures describe the session. Tool output and replies
        // may quote login errors from unrelated programs.
        if (ev.type === 'turn.failed' || ev.type === 'error') {
          turnFailed ||= ev.type === 'turn.failed';
          loginRequired ||= codexNeedsLogin(ev.error?.message ?? ev.error ?? ev.message);
        } else if (ev.type === 'thread.started' && typeof ev.thread_id === 'string') {
          await opts.callbacks.onThreadId(ev.thread_id);
        } else if (ev.type === 'item.started' && ev.item) {
          const item = ev.item;
          const callId = String(item.id || randomUUID());
          if (item.type === 'reasoning') {
            toolStartedAt.set(`r:${callId}`, Date.now());
            await opts.callbacks.onStatus('thinking');
          } else if (item.type === 'command_execution' || item.type === 'file_change' || item.type === 'mcp_tool_call') {
            const rawTool = item.tool || item.type;
            const args =
              item.arguments && typeof item.arguments === 'object'
                ? item.arguments
                : { command: item.command, changes: item.changes };
            const { toolName, args: normArgs } = normalizeIncomingTool(String(rawTool), args);
            const classified = classifyAgentTool(toolName, normArgs);
            const started = Date.now();
            toolStartedAt.set(callId, started);
            const toolEv = buildToolEventFromClassified(callId, toolName, normArgs, classified, started);
            await opts.callbacks.onStatus('tool', toolEv.label, toolEv.tool);
            await opts.callbacks.onToolStarted(toolEv);
          }
        } else if (ev.type === 'item.completed' && ev.item) {
          const item = ev.item;
          const callId = String(item.id || randomUUID());
          if (item.type === 'agent_message' && typeof item.text === 'string') {
            finalText = item.text;
            await opts.callbacks.onStatus('streaming');
            await opts.callbacks.onMessageComplete(msgId, item.text, 'final_answer');
          } else if (item.type === 'reasoning' && typeof item.text === 'string') {
            const started = toolStartedAt.get(`r:${callId}`) ?? Date.now();
            await opts.callbacks.onReasoningComplete(`reasoning:${callId}`, item.text, Math.max(0, Date.now() - started));
          } else if (item.type === 'command_execution' || item.type === 'file_change' || item.type === 'mcp_tool_call') {
            const rawTool = item.tool || item.type;
            const args =
              item.arguments && typeof item.arguments === 'object'
                ? item.arguments
                : { command: item.command, changes: item.changes };
            const { toolName, args: normArgs } = normalizeIncomingTool(String(rawTool), args);
            const classified = classifyAgentTool(toolName, normArgs);
            const started = toolStartedAt.get(callId) ?? Date.now();
            const finished = Date.now();
            const ok = item.status !== 'failed' && (typeof item.exit_code !== 'number' || item.exit_code === 0);
            const rawOut = item.aggregated_output ?? item.result ?? item.output ?? '';
            await opts.callbacks.onToolFinished(
              {
                ...buildToolEventFromClassified(callId, toolName, normArgs, classified, started),
                status: ok ? 'completed' : 'failed',
                ...(typeof item.exit_code === 'number' ? { exitCode: item.exit_code } : {}),
                outputPreview: previewText(rawOut, 2400),
                summary: summarizeToolResult(toolName, rawOut, ok) ?? classified.summary,
                finishedAt: finished,
                durationMs: Math.max(0, finished - started),
              },
              rawOut,
              normArgs,
            );
          }
        } else if (ev.type === 'turn.completed' && ev.usage) {
          const usage = normalizeUsage(ev.usage);
          if (usage) await opts.callbacks.onUsageUpdate(usage);
        }
      });
    });

    child.once('error', (err) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('close', (code) => {
      opts.signal.removeEventListener('abort', onAbort);
      void queue.then(() => {
        if (settled) return;
        settled = true;
        if (turnFailed || (code && !finalText.trim())) {
          if (loginRequired || codexNeedsLogin(stderr)) {
            reject(agentExitError(CODEX_LOGIN_REQUIRED, code));
            return;
          }
          const msg = stderr ? redactDiagnostic(stderr.split('\n').filter(Boolean).slice(-3).join(' ')) : '';
          reject(agentExitError(msg || (turnFailed ? 'Codex turn failed' : `Codex exited (${code})`), code));
        } else {
          resolve();
        }
      });
    });

    child.stdin.on('error', () => {});
    child.stdin.end(fullPrompt);
  });
}

// ---------------------------------------------------------------------------
// 2. CLAUDE CODE STREAM-JSON ADAPTER
// ---------------------------------------------------------------------------

export async function runClaudeStreamAdapter(opts: {
  bin: string;
  cwd: string;
  prompt: string;
  instructions?: string;
  model?: string;
  reasoning?: string;
  threadId?: string;
  mode?: AgentExecutionMode;
  permissionMode: AgentPermissionMode;
  mcpUrl?: string;
  localImagePaths?: string[];
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  const isPlan = opts.mode === 'plan';
  const effectiveMcpUrl = isPlan ? undefined : opts.mcpUrl;
  const tempDir = await mkdtemp(path.join(tmpdir(), 'opentv-claude-'));
  const mcpConfigPath = path.join(tempDir, 'mcp.json');
  try {
    const mcpServers = effectiveMcpUrl ? { opentv: { type: 'http', url: effectiveMcpUrl, ...turnHeaders(effectiveMcpUrl) } } : {};
    await writeFile(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2), { mode: 0o600 });

    const runOnce = async (resumeId: string | undefined, promptText: string) => {
      const args = [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
        ...(opts.instructions ? ['--append-system-prompt', opts.instructions] : []),
        ...(opts.model && opts.model !== 'default' ? ['--model', opts.model] : []),
        ...(resumeId ? ['--resume', resumeId] : []),
        ...(effectiveMcpUrl ? ['--mcp-config', mcpConfigPath] : []),
        ...(isPlan
          ? ['--permission-mode', 'plan']
          : opts.permissionMode === 'auto'
            ? ['--permission-mode', 'bypassPermissions']
            : ['--permission-mode', 'acceptEdits']),
      ];

      const command = await agentInvocation(opts.bin, args, { allowShell: true });
      await opts.callbacks.onStatus('connecting', 'Claude Code');

      let sawProgress = false;
      const toolRecords = new Map<string, { event: AgentToolEvent; args: Record<string, unknown>; startedAt: number }>();
      const activeTextByMsgId = new Map<string, string>();
      const activeThinkingById = new Map<string, { text: string; startedAt: number }>();

      await new Promise<void>((resolve, reject) => {
        const child = adoptAgentProcess(
          spawn(command.bin, command.args, {
            ...command.spawnOptions,
            env: buildExternalAgentEnv(process.env, effectiveMcpUrl, command.spawnOptions?.env),
            cwd: opts.cwd,
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
          }),
          command.spawnOptions,
        );
        let settled = false;
        let stderr = '';
        let currentMsgId = randomUUID();
        let currentReasoningId = `reasoning:${randomUUID()}`;

        const onAbort = () => {
          try {
            void stopChild(child);
          } catch {
            // ignore
          }
          if (!settled) {
            settled = true;
            reject(new Error('Agent conversation stopped'));
          }
        };
        opts.signal.addEventListener('abort', onAbort, { once: true });

        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (c: string) => {
          stderr = (stderr + c).slice(-8000);
        });

        const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
        let queue: Promise<unknown> = Promise.resolve();

        const finalizeThinking = async () => {
          const entry = activeThinkingById.get(currentReasoningId);
          if (entry && entry.text.trim()) {
            await opts.callbacks.onReasoningComplete(
              currentReasoningId,
              entry.text.trim(),
              Math.max(0, Date.now() - entry.startedAt),
            );
            activeThinkingById.delete(currentReasoningId);
            currentReasoningId = `reasoning:${randomUUID()}`;
          }
        };

        rl.on('line', (line) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) return;
          let ev: any;
          try {
            ev = JSON.parse(trimmed);
          } catch {
            return;
          }
          queue = queue
            .then(async () => {
              if (ev.type === 'system' && ev.subtype === 'init' && typeof ev.session_id === 'string') {
                await opts.callbacks.onThreadId(ev.session_id);
                if (typeof ev.model === 'string') await opts.callbacks.onModelResolved?.(ev.model);
                return;
              }
              if (ev.type === 'stream_event' && ev.event) {
                sawProgress = true;
                const inner = ev.event;
                if (inner.type === 'content_block_delta' && inner.delta) {
                  if (inner.delta.type === 'thinking_delta' && typeof inner.delta.thinking === 'string') {
                    const existing = activeThinkingById.get(currentReasoningId) ?? { text: '', startedAt: Date.now() };
                    existing.text += inner.delta.thinking;
                    activeThinkingById.set(currentReasoningId, existing);
                    await opts.callbacks.onStatus('thinking');
                    await opts.callbacks.onReasoningDelta(currentReasoningId, inner.delta.thinking);
                  } else if (inner.delta.type === 'text_delta' && typeof inner.delta.text === 'string') {
                    await finalizeThinking();
                    const prev = activeTextByMsgId.get(currentMsgId) ?? '';
                    activeTextByMsgId.set(currentMsgId, prev + inner.delta.text);
                    await opts.callbacks.onStatus('streaming');
                    await opts.callbacks.onMessageDelta(currentMsgId, inner.delta.text);
                  }
                }
                return;
              }
              if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
                sawProgress = true;
                for (const block of ev.message.content) {
                  if (block.type === 'thinking' && typeof block.thinking === 'string') {
                    const entry = activeThinkingById.get(currentReasoningId) ?? {
                      text: block.thinking,
                      startedAt: Date.now(),
                    };
                    activeThinkingById.set(currentReasoningId, entry);
                    await finalizeThinking();
                  } else if (block.type === 'text' && typeof block.text === 'string') {
                    await finalizeThinking();
                    const msgText = block.text;
                    // Always finalize under the active streaming currentMsgId so streamed deltas
                    // and the completed assistant payload update the same message without duplicates.
                    const id = currentMsgId;
                    activeTextByMsgId.set(id, msgText);
                    await opts.callbacks.onMessageComplete(id, msgText, 'final_answer');
                    currentMsgId = randomUUID();
                  } else if (block.type === 'tool_use') {
                    await finalizeThinking();
                    const callId = String(block.id || randomUUID());
                    const rawArgs = (block.input && typeof block.input === 'object' ? block.input : {}) as Record<
                      string,
                      unknown
                    >;
                    const { toolName, args: normArgs } = normalizeIncomingTool(String(block.name || 'tool'), rawArgs);
                    const classified = classifyAgentTool(toolName, normArgs);
                    const startedAt = Date.now();
                    const toolEv = buildToolEventFromClassified(callId, toolName, normArgs, classified, startedAt);
                    toolRecords.set(callId, { event: toolEv, args: normArgs, startedAt });
                    await opts.callbacks.onStatus('tool', toolEv.label, toolEv.tool);
                    await opts.callbacks.onToolStarted(toolEv);
                  }
                }
                return;
              }
              if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
                for (const block of ev.message.content) {
                  if (block.type === 'tool_result' && block.tool_use_id) {
                    const callId = String(block.tool_use_id);
                    const rec = toolRecords.get(callId);
                    const ok = !block.is_error;
                    const rawText =
                      typeof block.content === 'string'
                        ? block.content
                        : Array.isArray(block.content)
                          ? block.content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('\n')
                          : JSON.stringify(block.content ?? '');
                    let parsed: unknown = rawText;
                    try {
                      parsed = JSON.parse(rawText);
                    } catch {
                      // keep string
                    }
                    const finishedAt = Date.now();
                    const base: AgentToolEvent = rec?.event ?? {
                      callId,
                      tool: 'tool',
                      label: 'Tool',
                      status: 'running',
                      category: 'tool',
                      startedAt: finishedAt,
                    };
                    await opts.callbacks.onToolFinished(
                      {
                        ...base,
                        status: ok ? 'completed' : 'failed',
                        summary: summarizeToolResult(base.tool, parsed, ok) ?? base.summary,
                        outputPreview: previewText(parsed, 2400),
                        finishedAt,
                        durationMs: Math.max(0, finishedAt - base.startedAt),
                      },
                      parsed,
                      rec?.args,
                    );
                  }
                }
                await opts.callbacks.onStatus('thinking');
                return;
              }
              if (ev.type === 'result') {
                await finalizeThinking();
                const usage = normalizeUsage(ev.usage);
                if (usage) await opts.callbacks.onUsageUpdate(usage);
                if (ev.is_error || ev.is_api_error_message) {
                  throw new Error(typeof ev.result === 'string' ? ev.result : 'Claude Code turn failed');
                }
                if (typeof ev.result === 'string' && ev.result.trim() && activeTextByMsgId.size === 0) {
                  await opts.callbacks.onMessageComplete(currentMsgId, ev.result.trim(), 'final_answer');
                }
              }
            })
            .catch((err) => {
              if (!settled) {
                settled = true;
                reject(err instanceof Error ? err : new Error(String(err)));
              }
            });
        });

        child.once('error', (err) => {
          opts.signal.removeEventListener('abort', onAbort);
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
        child.once('close', (code) => {
          opts.signal.removeEventListener('abort', onAbort);
          void queue.then(() => {
            if (settled) return;
            settled = true;
            if (code && code !== 0 && !sawProgress) {
              const msg = stderr ? redactDiagnostic(stderr.split('\n').filter(Boolean).slice(-3).join(' ')) : '';
              reject(agentExitError(msg || `Claude Code exited (${code})`, code));
            } else {
              resolve();
            }
          });
        });
        // Keep project data and chat history off the process command line.
        child.stdin.on('error', () => {});
        child.stdin.end(promptText);
      }).catch(async (err) => {
        if (!sawProgress && resumeId && STALE_SESSION_RE.test(err instanceof Error ? err.message : String(err))) {
          await opts.callbacks.onStaleResume?.();
          await runOnce(undefined, promptText);
          return;
        }
        throw err;
      });
    };

    await runOnce(opts.threadId, opts.prompt);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// 3. ACP (AGENT CLIENT PROTOCOL) ADAPTER
// ---------------------------------------------------------------------------

function flattenAcpSelectOptions(options: unknown): any[] {
  if (!Array.isArray(options)) return [];
  return options.flatMap((entry: any) =>
    entry && typeof entry === 'object' && ('value' in entry || 'id' in entry)
      ? [entry]
      : Array.isArray(entry?.options)
        ? entry.options
        : [],
  );
}

function pickAcpConfigValues(configOptions: unknown): { modelOpt?: any; thoughtOpt?: any; modeOpt?: any } {
  if (!Array.isArray(configOptions)) return {};
  let modelOpt: any;
  let thoughtOpt: any;
  let modeOpt: any;
  for (const opt of configOptions) {
    if (!opt || typeof opt !== 'object') continue;
    const cat = String((opt as any).category || '').toLowerCase();
    const id = String((opt as any).id || '').toLowerCase();
    const type = String((opt as any).type || '').toLowerCase();
    if (!modelOpt && (cat === 'model' || id === 'model')) modelOpt = opt;
    if (!modeOpt && (cat === 'mode' || id === 'mode')) modeOpt = opt;
    if (
      !thoughtOpt &&
      (cat === 'thought_level' ||
        (cat === 'thinking' && (!type || type === 'select')) ||
        ['thought_level', 'reasoning_effort', 'reasoning', 'thinking', 'effort'].includes(id))
    ) {
      thoughtOpt = opt;
    }
  }
  return { modelOpt, thoughtOpt, modeOpt };
}

function pickAcpPlanModeValue(choices: readonly string[]): string | undefined {
  const cleaned = choices.map((c) => c.trim()).filter(Boolean);
  return (
    cleaned.find((c) => /^(plan|read[-_]?only|readonly|ask|chat)$/i.test(c)) ??
    cleaned.find((c) => /\b(plan|read[-_]?only|readonly)\b/i.test(c))
  );
}

function extractAcpDiffs(content: unknown): Array<{ path?: string; oldText?: string; newText?: string }> {
  if (!Array.isArray(content)) return [];
  const diffs: Array<{ path?: string; oldText?: string; newText?: string }> = [];
  for (const item of content) {
    if (item && typeof item === 'object' && item.type === 'diff' && typeof item.path === 'string') {
      diffs.push({
        path: item.path,
        oldText: typeof item.oldText === 'string' ? item.oldText : '',
        newText: typeof item.newText === 'string' ? item.newText : '',
      });
    }
  }
  return diffs;
}

export async function runAcpAdapter(opts: {
  agentDef: BuiltinAgentDef;
  bin: string;
  cwd: string;
  mcpUrl?: string;
  prompt: string;
  instructions?: string;
  model?: string;
  reasoning?: string;
  threadId?: string;
  mode?: AgentExecutionMode;
  permissionMode: AgentPermissionMode;
  mcpServers: AcpMcpServerEntry[];
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  let effectiveBin = opts.bin;
  if (opts.agentDef.acpBin && opts.agentDef.acpBin !== opts.agentDef.bin) {
    const alt = await resolveCliBinary(opts.agentDef.acpBin);
    if (alt) effectiveBin = alt;
  }
  const args = [...(opts.agentDef.acpArgs ?? ['--acp'])];
  const isAgy = opts.agentDef.id === 'agy';
  if (!isAgy && opts.model && opts.model !== 'default' && opts.agentDef.modelFlag) {
    args.push(opts.agentDef.modelFlag, opts.model);
  }
  const command = await agentInvocation(effectiveBin, args, { allowShell: true });
  await opts.callbacks.onStatus('connecting', opts.agentDef.label);

  let promptStarted = false;

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );

    let settled = false;
    let stderr = '';
    let reqId = 1;
    let acpSessionId: string | null = null;
    let replaySuppress = false;
    const msgId = randomUUID();
    let msgText = '';
    let reasoningId = `reasoning:${randomUUID()}`;
    let reasoningText = '';
    let reasoningStartedAt = 0;
    const toolsById = new Map<string, { event: AgentToolEvent; args: Record<string, unknown>; startedAt: number }>();
    const pending = new Map<
      number,
      { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
    >();

    const cleanup = () => {
      opts.signal.removeEventListener('abort', onAbort);
      for (const entry of pending.values()) clearTimeout(entry.timer);
      pending.clear();
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(promptStarted ? err : new AcpBootstrapError(err));
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const sendRaw = (payload: Record<string, unknown>) => {
      if (child.killed || !child.stdin.writable) return;
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    };

    const request = (method: string, params: Record<string, unknown>, timeoutMs = 45_000): Promise<any> => {
      return new Promise((res, rej) => {
        const id = reqId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`${opts.agentDef.label} ACP ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve: res, reject: rej, timer });
        sendRaw({ jsonrpc: '2.0', id, method, params });
      });
    };

    const onAbort = () => {
      if (acpSessionId) {
        sendRaw({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: acpSessionId } });
      }
      fail(new Error('Agent conversation stopped'));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    const finalizeReasoning = async () => {
      if (reasoningText.trim()) {
        await opts.callbacks.onReasoningComplete(
          reasoningId,
          reasoningText.trim(),
          Math.max(0, Date.now() - (reasoningStartedAt || Date.now())),
        );
        reasoningText = '';
        reasoningStartedAt = 0;
        reasoningId = `reasoning:${randomUUID()}`;
      }
    };

    const handleSessionUpdate = async (u: any) => {
      if (replaySuppress || !u || typeof u !== 'object') return;
      const type = String(u.sessionUpdate || u.type || '');
      if (type === 'agent_thought_chunk' && typeof u.content?.text === 'string') {
        if (!reasoningStartedAt) reasoningStartedAt = Date.now();
        reasoningText += u.content.text;
        await opts.callbacks.onStatus('thinking');
        await opts.callbacks.onReasoningDelta(reasoningId, u.content.text);
      } else if (type === 'agent_message_chunk' && typeof u.content?.text === 'string') {
        await finalizeReasoning();
        msgText += u.content.text;
        await opts.callbacks.onStatus('streaming');
        await opts.callbacks.onMessageDelta(msgId, u.content.text);
      } else if (type === 'tool_call') {
        await finalizeReasoning();
        const callId = String(u.toolCallId || u.id || randomUUID());
        const rawArgs = (u.rawInput && typeof u.rawInput === 'object' ? u.rawInput : {}) as Record<string, unknown>;
        const { toolName, args: normArgs } = normalizeIncomingTool(String(u.title || u.toolName || u.kind || 'tool'), rawArgs);
        const classified = classifyAgentTool(toolName, normArgs, { title: typeof u.title === 'string' ? u.title : undefined });
        const startedAt = Date.now();
        const ev = buildToolEventFromClassified(callId, toolName, normArgs, classified, startedAt);
        toolsById.set(callId, { event: ev, args: normArgs, startedAt });
        await opts.callbacks.onStatus('tool', ev.label, ev.tool);
        await opts.callbacks.onToolStarted(ev);
      } else if (type === 'tool_call_update') {
        const callId = String(u.toolCallId || u.id || '');
        const rec = toolsById.get(callId);
        if (!rec) return;
        const status = String(u.status || '');
        const diffs = extractAcpDiffs(u.content);
        const files: AgentFileOperation[] | undefined = diffs.length
          ? diffs.map((d) => {
              const { addedLines, removedLines, diffPreview } = buildUnifiedDiffPreview(
                d.oldText ?? '',
                d.newText ?? '',
              );
              return {
                action: d.oldText ? 'edit' : 'create',
                path: d.path || 'file',
                addedLines,
                removedLines,
                ...(diffPreview ? { diffPreview } : {}),
              };
            })
          : rec.event.files;
        if (status === 'completed' || status === 'failed') {
          const finishedAt = Date.now();
          const ok = status === 'completed';
          const ev: AgentToolEvent = {
            ...rec.event,
            status: ok ? 'completed' : 'failed',
            ...(files ? { files, fileOp: files[0] } : {}),
            outputPreview: previewText(u.rawOutput ?? u.content, 2400),
            summary: summarizeToolResult(rec.event.tool, u.rawOutput, ok) ?? rec.event.summary,
            finishedAt,
            durationMs: Math.max(0, finishedAt - rec.startedAt),
          };
          await opts.callbacks.onToolFinished(ev, u.rawOutput, rec.args);
          await opts.callbacks.onStatus('thinking');
        } else {
          await opts.callbacks.onToolUpdated({
            ...rec.event,
            ...(files ? { files, fileOp: files[0] } : {}),
          });
        }
      } else if (type === 'plan' && Array.isArray(u.entries)) {
        const entries: AgentPlanEntry[] = u.entries.map((e: any) => ({
          content: String(e.content || e.step || ''),
          status:
            e.status === 'completed'
              ? 'completed'
              : e.status === 'in_progress' || e.status === 'inProgress'
                ? 'in_progress'
                : 'pending',
        }));
        await opts.callbacks.onPlanUpdate(entries);
      } else if (type === 'usage_update') {
        const usage = normalizeUsage(u);
        if (usage) await opts.callbacks.onUsageUpdate(usage);
      }
    };

    const handleServerRequest = async (msg: any) => {
      const { id, method, params: p = {} } = msg;
      if (method === 'session/request_permission') {
        const options = Array.isArray(p.options) ? p.options : [];
        const allowOpt = options.find((o: any) => String(o.kind || '').includes('allow'));
        const rejectOpt = options.find((o: any) => String(o.kind || '').includes('reject'));
        if (opts.permissionMode === 'auto' && opts.mode !== 'plan') {
          sendRaw({
            jsonrpc: '2.0',
            id,
            result: allowOpt ? { outcome: { outcome: 'selected', optionId: allowOpt.optionId } } : { outcome: { outcome: 'cancelled' } },
          });
          return;
        }
        const title = String(p.toolCall?.title || '需要权限确认');
        const accepted = await opts.callbacks.onApprovalRequest('tool', title, previewText(p.toolCall, 600) ?? title);
        const chosen = accepted ? allowOpt : rejectOpt;
        sendRaw({
          jsonrpc: '2.0',
          id,
          result: chosen ? { outcome: { outcome: 'selected', optionId: chosen.optionId } } : { outcome: { outcome: 'cancelled' } },
        });
        return;
      }
      sendRaw({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported host method: ${method}` } });
    };

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => {
      stderr = (stderr + c).slice(-8000);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let queue: Promise<unknown> = Promise.resolve();

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      let msg: any;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.method && msg.id !== undefined) {
        queue = queue
          .then(() => handleServerRequest(msg))
          .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
      } else if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id)!;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(typeof msg.error.message === 'string' ? msg.error.message : JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
      } else if (msg.method === 'session/update' && msg.params?.update) {
        queue = queue
          .then(() => handleSessionUpdate(msg.params.update))
          .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
      }
    });

    child.once('error', (err) => fail(err));
    child.once('close', (code, exitSignal) => {
      void queue.then(() => {
        if (settled) return;
        const msg = stderr ? redactDiagnostic(stderr.split('\n').filter(Boolean).slice(-3).join(' ')) : '';
        fail(agentExitError(msg || `${opts.agentDef.label} ACP exited (${code ?? 'signal'})`, code, exitSignal));
      });
    });

    void (async () => {
      const initResult = await request('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'opentv_studio', version: '1.0.0' },
        clientCapabilities: {},
      });
      const caps = initResult?.agentCapabilities ?? {};
      const canLoad = Boolean(caps.loadSession || caps.load_session || caps.sessionCapabilities?.load || caps.sessionCapabilities?.resume);

      let sessionResult: any;
      if (opts.threadId && canLoad) {
        replaySuppress = true;
        try {
          const loadMethod = caps.sessionCapabilities?.resume ? 'session/resume' : 'session/load';
          sessionResult = await request(loadMethod, {
            sessionId: opts.threadId,
            cwd: opts.cwd,
            mcpServers: opts.mcpServers,
          });
          acpSessionId = opts.threadId;
        } catch (loadErr) {
          acpSessionId = null;
          if (STALE_SESSION_RE.test(loadErr instanceof Error ? loadErr.message : String(loadErr))) {
            await opts.callbacks.onStaleResume?.();
          }
        } finally {
          // Drain queued replay notifications before allowing live updates through.
          await queue.catch(() => {});
          replaySuppress = false;
        }
      }

      const newSession = !acpSessionId;
      if (!acpSessionId) {
        sessionResult = await request('session/new', {
          cwd: opts.cwd,
          mcpServers: opts.mcpServers,
        });
        acpSessionId = String(sessionResult?.sessionId || '');
        if (!acpSessionId) throw new Error(`${opts.agentDef.label} ACP did not return sessionId`);
      }

      const { modelOpt, thoughtOpt, modeOpt } = pickAcpConfigValues(sessionResult?.configOptions);
      if (opts.mode === 'plan') {
        if (modeOpt?.id) {
          const modeChoices = flattenAcpSelectOptions(modeOpt.options).map((o: any) =>
            String(o.value ?? o.id ?? ''),
          );
          const planValue = pickAcpPlanModeValue(modeChoices);
          if (planValue && modeOpt.currentValue !== planValue) {
            await request('session/set_config_option', {
              sessionId: acpSessionId,
              configId: modeOpt.id,
              value: planValue,
            });
          }
        } else if (Array.isArray(sessionResult?.modes?.availableModes)) {
          const availableModeIds = (sessionResult.modes.availableModes as any[]).map((m: any) =>
            String(m?.id ?? m?.value ?? m?.name ?? ''),
          );
          const planModeId = pickAcpPlanModeValue(availableModeIds);
          if (planModeId && sessionResult.modes.currentModeId !== planModeId) {
            await request('session/set_mode', {
              sessionId: acpSessionId,
              modeId: planModeId,
            });
          }
        }
      }
      // agy acp rejects --model. Negotiate before the first prompt so a
      // rejected selection can still fall back without replaying a turn.
      if (isAgy && opts.model && opts.model !== 'default') {
        const current = modelOpt?.currentValue ?? sessionResult?.models?.currentModelId;
        if (current !== opts.model) {
          if (modelOpt?.id) {
            await request('session/set_config_option', {
              sessionId: acpSessionId, configId: modelOpt.id, value: opts.model,
            });
          } else {
            await request('session/set_model', { sessionId: acpSessionId, modelId: opts.model });
          }
        }
      } else if (opts.model && opts.model !== 'default' && modelOpt?.id) {
        const modelChoices = flattenAcpSelectOptions(modelOpt.options).map((o: any) => String(o.value ?? o.id ?? ''));
        if (!modelChoices.length || modelChoices.includes(opts.model)) {
          await request('session/set_config_option', {
            sessionId: acpSessionId,
            configId: modelOpt.id,
            value: opts.model,
          }).catch(() => {});
        }
      }
      if (newSession) await opts.callbacks.onThreadId(acpSessionId);
      if (opts.reasoning && opts.reasoning !== 'default' && thoughtOpt?.id) {
        const effortChoices = flattenAcpSelectOptions(thoughtOpt.options).map((o: any) => String(o.value ?? o.id ?? ''));
        const matched = matchSupportedReasoning(effortChoices, opts.reasoning) ?? opts.reasoning;
        await request('session/set_config_option', {
          sessionId: acpSessionId,
          configId: thoughtOpt.id,
          value: matched,
        }).catch(() => {});
      }

      promptStarted = true;
      const fullText = opts.instructions && !opts.threadId ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
      const promptRes = await request(
        'session/prompt',
        {
          sessionId: acpSessionId,
          prompt: [{ type: 'text', text: fullText }],
        },
        ACP_PROMPT_MAX_TIMEOUT_MS,
      );
      // Drain all queued session/update notifications before finalizing text and closing the child.
      await queue.catch(() => {});
      await finalizeReasoning();
      const usage = normalizeUsage(promptRes?.usage);
      if (usage) await opts.callbacks.onUsageUpdate(usage);
      if (msgText.trim()) await opts.callbacks.onMessageComplete(msgId, msgText, 'final_answer');
      finish();
    })().catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
  });
}

// ---------------------------------------------------------------------------
// 4. ANTIGRAVITY (AGY) STREAM-JSON FALLBACK ADAPTER
// ---------------------------------------------------------------------------

export async function runAgyStreamJsonAdapter(opts: {
  bin: string;
  cwd: string;
  mcpUrl?: string;
  prompt: string;
  instructions?: string;
  model?: string;
  threadId?: string;
  mode?: AgentExecutionMode;
  permissionMode: AgentPermissionMode;
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  const fullPrompt = opts.instructions ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    ...(opts.mode === 'plan' ? ['--mode', 'plan'] : []),
    ...(opts.model && opts.model !== 'default' ? ['--model', opts.model] : []),
    ...(opts.threadId ? ['--resume', opts.threadId] : []),
    ...(opts.mode === 'auto' && opts.permissionMode === 'auto' ? ['--dangerously-skip-permissions'] : []),
  ];
  const command = await agentInvocation(opts.bin, args, { allowShell: true });
  await opts.callbacks.onStatus('connecting', 'Antigravity');

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );
    let settled = false;
    let stderr = '';
    const msgId = randomUUID();
    let streamedText = '';
    let resultError: string | undefined;
    const activeTools = new Map<string, { event: AgentToolEvent; args: Record<string, unknown>; startedAt: number }>();

    const onAbort = () => {
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        reject(new Error('Agent conversation stopped'));
      }
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => {
      stderr = (stderr + c).slice(0, 8000);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let queue: Promise<unknown> = Promise.resolve();

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (!trimmed.startsWith('{')) {
        queue = queue.then(async () => {
          streamedText += `${trimmed}\n`;
          await opts.callbacks.onStatus('streaming');
          await opts.callbacks.onMessageDelta(msgId, `${trimmed}\n`);
        });
        return;
      }
      let ev: any;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }
      queue = queue.then(async () => {
        // agy stream-json delivers one terminal result per input line. Keep
        // accepting the message/tool events from earlier CLI versions below.
        if (ev.event === 'result' && ev.result) {
          const result = ev.result;
          if (result.status === 'ERROR') resultError = typeof result.error === 'string' ? result.error : '';
          if (typeof result.conversation_id === 'string' && result.conversation_id) {
            await opts.callbacks.onThreadId(result.conversation_id);
          }
          if (!streamedText && typeof result.response === 'string') streamedText = result.response;
          const usage = normalizeUsage(result.usage);
          if (usage) await opts.callbacks.onUsageUpdate(usage);
          return;
        }
        if (typeof ev.session_id === 'string' && ev.session_id) {
          await opts.callbacks.onThreadId(ev.session_id);
        }
        if (ev.type === 'message' && ev.role === 'assistant' && typeof ev.content === 'string') {
          streamedText += ev.content;
          await opts.callbacks.onStatus('streaming');
          await opts.callbacks.onMessageDelta(msgId, ev.content);
        } else if (ev.type === 'tool_use') {
          const callId = String(ev.tool_id || randomUUID());
          const rawArgs = (ev.parameters && typeof ev.parameters === 'object' ? ev.parameters : {}) as Record<
            string,
            unknown
          >;
          const { toolName, args: normArgs } = normalizeIncomingTool(String(ev.tool_name || 'tool'), rawArgs);
          const classified = classifyAgentTool(toolName, normArgs);
          const startedAt = Date.now();
          const toolEv = buildToolEventFromClassified(callId, toolName, normArgs, classified, startedAt);
          activeTools.set(callId, { event: toolEv, args: normArgs, startedAt });
          await opts.callbacks.onStatus('tool', toolEv.label, toolEv.tool);
          await opts.callbacks.onToolStarted(toolEv);
        } else if (ev.type === 'tool_result') {
          const callId = String(ev.tool_id || '');
          const rec = activeTools.get(callId);
          if (rec) {
            const ok = ev.status !== 'error' && ev.status !== 'failed';
            const finishedAt = Date.now();
            await opts.callbacks.onToolFinished(
              {
                ...rec.event,
                status: ok ? 'completed' : 'failed',
                summary: summarizeToolResult(rec.event.tool, ev.output, ok) ?? rec.event.summary,
                outputPreview: previewText(ev.output, 2400),
                finishedAt,
                durationMs: Math.max(0, finishedAt - rec.startedAt),
              },
              ev.output,
              rec.args,
            );
            await opts.callbacks.onStatus('thinking');
          }
        } else if (ev.type === 'result' && ev.stats) {
          const usage = normalizeUsage(ev.stats);
          if (usage) await opts.callbacks.onUsageUpdate(usage);
        }
      });
    });

    child.once('error', (err) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('close', (code, exitSignal) => {
      opts.signal.removeEventListener('abort', onAbort);
      void queue.then(async () => {
        if (settled) return;
        settled = true;
        if (code !== 0 || resultError !== undefined) {
          // Help text can end in a list of subcommands. Only surface known
          // launch errors from result.error, which can contain private data.
          const diagnostic = resultError || stderr;
          const cause = diagnostic.match(/flags? provided but not defined: -{1,2}[\w-]+|authentication (?:required|failed(?: or timed out)?)/i);
          const msg = cause?.[0] ?? (resultError === undefined
            ? redactDiagnostic(stderr.split('\n').filter(Boolean).slice(-3).join(' '))
            : 'reported a failed turn.');
          reject(agentExitError(`Antigravity ${msg || `exited (${exitSignal ?? code})`}`, code, exitSignal));
          return;
        }
        if (streamedText.trim()) {
          await opts.callbacks.onMessageComplete(msgId, streamedText.trim(), 'final_answer');
        }
        resolve();
      });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ event: 'user', message: { content: fullPrompt } }) + '\n');
  });
}

// ---------------------------------------------------------------------------
// 5. PI RPC & GENERIC CLI FALLBACK ADAPTERS
// ---------------------------------------------------------------------------

export async function runPiRpcAdapter(opts: {
  bin: string;
  cwd: string;
  mcpUrl?: string;
  prompt: string;
  instructions?: string;
  model?: string;
  reasoning?: string;
  mode?: AgentExecutionMode;
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  const args = [
    '--mode',
    'rpc',
    '--no-session',
    ...(opts.mode === 'plan' ? ['--no-tools'] : []),
    ...(opts.model && opts.model !== 'default' ? ['--model', opts.model] : []),
    ...(opts.reasoning && opts.reasoning !== 'default' ? ['--thinking', opts.reasoning] : []),
  ];
  const command = await agentInvocation(opts.bin, args, { allowShell: true });
  await opts.callbacks.onStatus('connecting', 'Pi');

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );
    let settled = false;
    let stderr = '';
    const msgId = randomUUID();
    let msgText = '';
    const toolsById = new Map<string, { event: AgentToolEvent; startedAt: number; args: Record<string, unknown> }>();

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      opts.signal.removeEventListener('abort', onAbort);
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => {
      try {
        child.stdin.write(`${JSON.stringify({ id: 'abort-1', type: 'abort' })}\n`);
      } catch {
        // ignore
      }
      finish(new Error('Agent conversation stopped'));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let queue: Promise<unknown> = Promise.resolve();

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev: any;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }
      queue = queue
        .then(async () => {
          if (ev.type === 'message_update' && ev.assistantMessageEvent?.type === 'text_delta') {
            const delta = String(ev.assistantMessageEvent.delta ?? '');
            msgText += delta;
            await opts.callbacks.onStatus('streaming');
            await opts.callbacks.onMessageDelta(msgId, delta);
          } else if (ev.type === 'tool_execution_start') {
            const callId = String(ev.toolCallId || randomUUID());
            const args = (ev.args && typeof ev.args === 'object' ? ev.args : {}) as Record<string, unknown>;
            const { toolName, args: normArgs } = normalizeIncomingTool(String(ev.toolName || 'tool'), args);
            const classified = classifyAgentTool(toolName, normArgs);
            const startedAt = Date.now();
            const toolEv = buildToolEventFromClassified(callId, toolName, normArgs, classified, startedAt);
            toolsById.set(callId, { event: toolEv, startedAt, args: normArgs });
            await opts.callbacks.onStatus('tool', toolEv.label, toolName);
            await opts.callbacks.onToolStarted(toolEv);
          } else if (ev.type === 'tool_execution_end') {
            const callId = String(ev.toolCallId || '');
            const rec = toolsById.get(callId);
            if (rec) {
              const now = Date.now();
              const ok = !ev.isError;
              await opts.callbacks.onToolFinished(
                {
                  ...rec.event,
                  status: ok ? 'completed' : 'failed',
                  outputPreview: previewText(ev.result, 2400),
                  finishedAt: now,
                  durationMs: Math.max(0, now - rec.startedAt),
                },
                ev.result,
                rec.args,
              );
            }
          } else if (ev.type === 'agent_end' || (ev.type === 'response' && ev.command === 'prompt' && ev.success === false)) {
            if (ev.success === false) throw new Error(ev.error || 'Pi agent failed');
            if (msgText) await opts.callbacks.onMessageComplete(msgId, msgText, 'final_answer');
            finish();
          }
        })
        .catch((err) => finish(err instanceof Error ? err : new Error(String(err))));
    });

    child.once('error', finish);
    child.once('close', (code) => {
      void queue.then(() => {
        if (settled) return;
        if (code && code !== 0 && !msgText.trim()) {
          const detail = stderr ? redactDiagnostic(stderr) : '';
          finish(agentExitError(detail || `Pi exited (${code})`, code));
        } else {
          void Promise.resolve(msgText ? opts.callbacks.onMessageComplete(msgId, msgText, 'final_answer') : undefined).then(
            () => finish(),
            finish,
          );
        }
      });
    });

    const fullPrompt = opts.instructions ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify({ id: 'prompt-1', type: 'prompt', message: fullPrompt })}\n`);
  });
}

const UNSAFE_PLAN_MODE_FLAGS_RE =
  /^(--yes|--yes-always|-y|--yolo|--dangerously-skip-permissions|--bypass-permissions|--auto-approve|--full-auto|--allow-all)$/i;

export async function runDshHeadlessAdapter(opts: {
  bin: string;
  cwd: string;
  mcpUrl?: string;
  prompt: string;
  instructions?: string;
  model?: string;
  mode?: AgentExecutionMode;
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  const fullPrompt = opts.instructions ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
  const args = buildDshHeadlessArgs({
    prompt: fullPrompt,
    model: opts.model && opts.model !== 'default' ? opts.model : undefined,
    mode: opts.mode,
    mcpUrl: opts.mode === 'plan' ? undefined : opts.mcpUrl,
    cwd: opts.cwd,
  });
  const command = await agentInvocation(opts.bin, args);
  await opts.callbacks.onStatus('connecting', 'DeepSeek Harness (dsh)');
  const msgId = randomUUID();

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl && opts.mode !== 'plan' ? opts.mcpUrl : undefined, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );
    let buf = '';
    let fullText = '';
    let stderr = '';
    let lastErr = '';
    let settled = false;

    const onAbort = () => {
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        reject(new Error('Agent conversation stopped'));
      }
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    const handleLine = (line: string) => {
      const parsed = parseDshOutputLine(line);
      if (parsed.kind === 'delta' && parsed.text) {
        if (parsed.snapshot && fullText.trimEnd() === parsed.text.trimEnd()) return;
        fullText += parsed.text;
        void opts.callbacks.onStatus('streaming');
        void opts.callbacks.onMessageDelta(msgId, parsed.text);
      } else if (parsed.kind === 'error' && parsed.text) {
        lastErr = parsed.text;
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (settled) return;
      buf += chunk;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) handleLine(line);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once('error', (err) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('close', (code) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (settled) return;
      if (buf.trim()) handleLine(buf);
      settled = true;
      if (opts.signal.aborted) {
        resolve();
        return;
      }
      if (code !== 0 || (lastErr && !fullText.trim())) {
        const detail = redactDiagnostic((lastErr || stderr).trim());
        reject(agentExitError(detail || `DeepSeek Harness exited with code ${code ?? 'unknown'}`, code));
        return;
      }
      void Promise.resolve(
        fullText.trim() ? opts.callbacks.onMessageComplete(msgId, fullText.trimEnd(), 'final_answer') : undefined,
      ).then(() => resolve(), reject);
    });
  });
}

export async function runHermesOneShotAdapter(opts: {
  bin: string;
  cwd: string;
  prompt: string;
  instructions?: string;
  model?: string;
  mode?: AgentExecutionMode;
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  const fullPrompt = opts.instructions ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
  const toolset = opts.mode === 'plan' ? 'todo' : 'opentv';
  const args = [
    ...(opts.model && opts.model !== 'default' ? ['--model', opts.model] : []),
    '--toolsets',
    toolset,
    '-z',
    fullPrompt,
  ];
  const command = await agentInvocation(opts.bin, args);
  await opts.callbacks.onStatus('connecting', 'Hermes Agent');
  const msgId = randomUUID();

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, undefined, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );
    let stdout = '';
    let stderr = '';
    let settled = false;

    const onAbort = () => {
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        reject(new Error('Agent conversation stopped'));
      }
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      void opts.callbacks.onStatus('streaming');
      void opts.callbacks.onMessageDelta(msgId, chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once('error', (err) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('close', (code) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      if (opts.signal.aborted) {
        resolve();
        return;
      }
      if (code !== 0 && !stdout.trim()) {
        const detail = redactDiagnostic(stderr.trim());
        reject(agentExitError(detail || `Hermes exited with code ${code ?? 'unknown'}`, code));
        return;
      }
      void Promise.resolve(
        stdout.trim() ? opts.callbacks.onMessageComplete(msgId, stdout.trim(), 'final_answer') : undefined,
      ).then(() => resolve(), reject);
    });
  });
}

export async function runCliFallbackAdapter(opts: {
  agentDef?: BuiltinAgentDef;
  bin: string;
  cwd: string;
  mcpUrl?: string;
  prompt: string;
  instructions?: string;
  model?: string;
  mode?: AgentExecutionMode;
  customStartArgs?: string[];
  signal: AbortSignal;
  callbacks: ProviderAdapterCallbacks;
}): Promise<void> {
  opts.signal.throwIfAborted();
  const fullPrompt = opts.instructions ? `${opts.instructions}\n\n${opts.prompt}` : opts.prompt;
  const isAider = opts.agentDef?.id === 'aider';
  if (opts.mode === 'plan' && isAider) {
    throw new Error('Aider cannot be executed in read-only plan mode.');
  }
  const rawArgs = [...(opts.customStartArgs ?? opts.agentDef?.startArgs ?? [])];
  if (opts.mode === 'plan') {
    const unsafeFlag = rawArgs.find((arg) => UNSAFE_PLAN_MODE_FLAGS_RE.test(arg.trim()));
    if (unsafeFlag) {
      throw new Error(`Refusing to run CLI agent in read-only plan mode with unsafe auto-approve flag "${unsafeFlag}".`);
    }
  }
  let promptInArgs = isAider;
  const args = rawArgs.map((arg) => {
    let next = arg;
    if (next.includes('{prompt}')) {
      promptInArgs = true;
      next = next.replaceAll('{prompt}', fullPrompt);
    }
    if (next.includes('{cwd}')) {
      next = next.replaceAll('{cwd}', opts.cwd);
    }
    return next;
  });
  if (opts.model && opts.model !== 'default' && opts.agentDef?.modelFlag) {
    args.push(opts.agentDef.modelFlag, opts.model);
  }
  if (isAider) {
    args.push('--yes-always', '--no-auto-commits', '--no-pretty', '--message', fullPrompt);
  }

  const command = await agentInvocation(opts.bin, args, { allowShell: true });
  await opts.callbacks.onStatus('connecting', opts.agentDef?.label || 'Agent');
  const msgId = randomUUID();

  await new Promise<void>((resolve, reject) => {
    const child = adoptAgentProcess(
      spawn(command.bin, command.args, {
        ...command.spawnOptions,
        env: buildExternalAgentEnv(process.env, opts.mcpUrl, command.spawnOptions?.env),
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
      command.spawnOptions,
    );
    let stdout = '';
    let stderr = '';
    let settled = false;

    const onAbort = () => {
      try {
        void stopChild(child);
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        reject(new Error('Agent conversation stopped'));
      }
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      void opts.callbacks.onStatus('streaming');
      void opts.callbacks.onMessageDelta(msgId, chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once('error', (err) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('close', (code) => {
      opts.signal.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      if (opts.signal.aborted) {
        resolve();
        return;
      }
      if (code && code !== 0 && !stdout.trim()) {
        const rawDetail = stderr.trim().split('\n').filter(Boolean).slice(-3).join(' ');
        const detail = rawDetail ? redactDiagnostic(rawDetail) : '';
        reject(agentExitError(detail || `${opts.agentDef?.label ?? 'Agent'} exited with code ${code ?? 'unknown'}`, code));
        return;
      }
      void Promise.resolve(
        stdout.trim() ? opts.callbacks.onMessageComplete(msgId, stdout.trim(), 'final_answer') : undefined,
      ).then(() => resolve(), reject);
    });

    child.stdin.on('error', () => {});
    if (promptInArgs) {
      child.stdin.end();
    } else {
      child.stdin.end(`${fullPrompt}\n`);
    }
  });
}
