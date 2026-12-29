import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { searchDirs } from '../toolchain.ts';
import { buildExternalAgentEnv } from './environment.ts';
import { ensureMacOsIsolatedKeychain } from './macos-isolated-keychain.ts';
import { agentInvocation, type AgentInvocation } from './invocation.ts';
export { agentInvocation, type AgentInvocation } from './invocation.ts';
import { spawnManaged as spawn } from '../child-processes.ts';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentDiscoveryKind, AgentModelOption, LocalAgentInfo, LocalAgentProbeState } from '../../../../packages/opentv-shared/types.ts';
import { getOpenTvConfigPath, getProviderService, type CustomAgentConfig } from '../providers/store.ts';
import { writeJsonAtomic } from '../projects/store.ts';

const DISCOVERY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MEMORY_CACHE_TTL_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 18_000;
const ACP_CATALOG_GRACE_MS = 3_500;
const MAX_NDJSON_BYTES = 4 * 1024 * 1024;
const PI_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export interface BuiltinAgentDef {
  id: string;
  label: string;
  bin: string;
  binAliases?: string[];
  icon: string;
  supportsMcp: boolean;
  discovery: AgentDiscoveryKind;
  defaultModels: string[];
  description: string;
  website: string;
  loginArgs?: string[];
  loginHint?: string;
  startArgs?: string[];
  modelArgs?: string[];
  acpArgs?: string[];
  acpFallbacks?: string[][];
  acpBin?: string;
  modelFlag?: string;
}

export const BUILTIN_LOCAL_AGENTS: BuiltinAgentDef[] = [
  {
    id: 'agy',
    label: 'Antigravity',
    bin: 'agy',
    binAliases: ['antigravity'],
    icon: 'antigravity',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    modelArgs: ['models'],
    modelFlag: '--model',
    defaultModels: [
      'gemini-4-neon-high',
      'gemini-4-carbon',
      'gemini-4-hydrogen-high',
      'claude-sonnet-5-5-medium',
      'claude-opus-5-5-high',
    ],
    description: 'Antigravity CLI (`agy acp` / `agy --output-format stream-json`) with MCP.',
    website: 'https://antigravity.google/cli',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'codex',
    label: 'Codex',
    bin: 'codex',
    icon: 'codex',
    supportsMcp: true,
    discovery: 'codex',
    modelFlag: '--model',
    loginArgs: ['login'],
    defaultModels: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-astra'],
    description: 'OpenAI Codex CLI (`codex app-server` / `codex exec --json`) with workspace access & MCP.',
    website: 'https://github.com/openai/codex',
    loginHint: 'Run `codex login` in your terminal',
  },
  {
    id: 'dsh',
    label: 'DeepSeek Harness (dsh)',
    bin: 'dsh',
    icon: 'deepseek',
    supportsMcp: true,
    discovery: 'help',
    defaultModels: ['default', 'deepseek-flash', 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash', 'deepseek-v4.1', 'deepseek-chat', 'deepseek-v4-pro'],
    description: 'DeepSeek Harness CLI (`dsh --profile headless`) with Cordis plugin & MCP support.',
    website: 'https://github.com/deepseek-ai/dsh',
    loginHint: `Set DEEPSEEK_API_KEY in the environment that launches ${BRAND.displayName}`,
  },
  {
    id: 'claude',
    label: 'Claude Code',
    bin: 'claude',
    icon: 'claude-code',
    supportsMcp: true,
    discovery: 'claude',
    modelFlag: '--model',
    loginArgs: ['auth', 'login'],
    defaultModels: ['sonnet', 'opus', 'haiku'],
    description: 'Anthropic Claude Code CLI (`claude --print --output-format stream-json`).',
    website: 'https://code.claude.com/docs/en/setup',
    loginHint: 'Run `claude auth login` in your terminal',
  },
  {
    id: 'kimi',
    label: 'Kimi Code',
    bin: 'kimi',
    icon: 'kimi',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['kimi-k2', 'kimi-k2-thinking'],
    description: 'Moonshot Kimi Code CLI agent.',
    website: 'https://github.com/MoonshotAI/kimi-code',
    loginHint: 'Run `/login` inside Kimi Code',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    bin: 'opencode',
    icon: 'opencode',
    supportsMcp: true,
    discovery: 'lines',
    modelArgs: ['models'],
    acpArgs: ['acp'],
    modelFlag: '--model',
    loginArgs: ['auth', 'login'],
    defaultModels: ['anthropic/claude-sonnet-4-5', 'openai/gpt-5'],
    description: 'OpenCode CLI agent.',
    website: 'https://opencode.ai/docs/',
    loginHint: 'Run `opencode auth login` in your terminal',
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    bin: 'gemini',
    icon: 'gemini',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['--acp'],
    acpFallbacks: [['--experimental-acp']],
    modelFlag: '--model',
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    description: 'Google Gemini CLI agent.',
    website: 'https://github.com/google-gemini/gemini-cli',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'cursor-agent',
    label: 'Cursor Agent',
    bin: 'cursor-agent',
    binAliases: ['agent'],
    icon: 'cursor-agent',
    supportsMcp: true,
    discovery: 'lines',
    modelArgs: ['models'],
    acpArgs: ['acp'],
    modelFlag: '--model',
    loginArgs: ['login'],
    defaultModels: ['auto', 'claude-sonnet-4-5', 'gpt-5'],
    description: 'Cursor headless CLI agent.',
    website: 'https://cursor.com/docs/cli/overview',
    loginHint: 'Run `cursor-agent login` in your terminal',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot CLI',
    bin: 'copilot',
    icon: 'copilot',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['--acp'],
    modelFlag: '--model',
    defaultModels: ['claude-sonnet-4.5', 'gpt-5'],
    description: 'GitHub Copilot CLI agent.',
    website: 'https://github.com/github/copilot-cli',
    loginHint: 'Run `/login` inside Copilot CLI',
  },
  {
    id: 'qwen',
    label: 'Qwen Code',
    bin: 'qwen',
    icon: 'qwencloud',
    supportsMcp: true,
    discovery: 'qwen',
    acpArgs: ['--acp'],
    modelFlag: '--model',
    defaultModels: ['qwen3-coder-plus'],
    description: 'Alibaba Qwen Code CLI agent.',
    website: 'https://github.com/QwenLM/qwen-code',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'pi',
    label: 'Pi',
    bin: 'pi',
    icon: 'pi',
    supportsMcp: false,
    discovery: 'pi',
    modelArgs: ['--list-models'],
    modelFlag: '--model',
    defaultModels: ['default'],
    description: 'Pi coding agent.',
    website: 'https://github.com/badlogic/pi-mono',
    loginHint: 'Run `/login` inside Pi',
  },
  {
    id: 'hermes',
    label: 'Hermes Agent',
    bin: 'hermes',
    icon: 'hermes',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    modelFlag: '--model',
    loginArgs: ['setup'],
    defaultModels: ['default'],
    description: 'Nous Research Hermes Agent.',
    website: 'https://hermes-agent.nousresearch.com/docs/',
    loginHint: 'Run `hermes setup` in your terminal',
  },
  {
    id: 'kiro',
    label: 'Kiro CLI',
    bin: 'kiro-cli',
    icon: 'kiro',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp', '--agent-engine=v3', '--auth-method=cli'],
    acpFallbacks: [['acp', '--agent-engine=v3'], ['acp']],
    startArgs: ['chat'],
    loginArgs: ['login'],
    defaultModels: ['default'],
    description: 'AWS Kiro CLI agent.',
    website: 'https://kiro.dev/docs/cli/',
    loginHint: 'Run `kiro-cli login` in your terminal',
  },
  {
    id: 'kilo',
    label: 'Kilo Code',
    bin: 'kilo',
    icon: 'kilo',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    modelArgs: ['models'],
    defaultModels: ['default'],
    description: 'Kilo Code CLI agent.',
    website: 'https://kilo.ai/docs/cli',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'vibe',
    label: 'Mistral Vibe',
    bin: 'vibe',
    icon: 'mistral',
    supportsMcp: true,
    discovery: 'vibe',
    acpBin: 'vibe-acp',
    acpArgs: [],
    defaultModels: ['devstral'],
    description: 'Mistral Vibe CLI agent.',
    website: 'https://github.com/mistralai/mistral-vibe',
    loginHint: 'Configure using the official Mistral Vibe guide',
  },
  {
    id: 'amp',
    label: 'Amp',
    bin: 'amp',
    icon: 'amp',
    supportsMcp: true,
    discovery: 'amp',
    acpBin: 'amp-acp',
    acpArgs: [],
    defaultModels: ['default'],
    description: 'Sourcegraph Amp CLI agent.',
    website: 'https://ampcode.com/manual#install',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'devin',
    label: 'Devin',
    bin: 'devin',
    icon: 'devin',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['default'],
    description: 'Cognition Devin CLI agent.',
    website: 'https://cli.devin.ai/docs',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'grok-build',
    label: 'Grok Build',
    bin: 'grok',
    icon: 'grok',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['agent', 'stdio'],
    modelArgs: ['models'],
    modelFlag: '--model',
    loginArgs: ['login', '--oauth'],
    defaultModels: ['grok-4'],
    description: 'xAI Grok Build CLI agent.',
    website: 'https://x.ai/cli',
    loginHint: 'Run `grok login --oauth` in your terminal',
  },
  {
    id: 'codebuddy',
    label: 'CodeBuddy Code',
    bin: 'codebuddy',
    icon: 'codebuddy',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['--acp'],
    modelFlag: '--model',
    defaultModels: ['default'],
    description: 'Tencent CodeBuddy Code CLI agent.',
    website: 'https://www.codebuddy.cn',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'qoder',
    label: 'Qoder CLI',
    bin: 'qodercli',
    icon: 'qoder',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['--acp'],
    modelFlag: '--model',
    loginArgs: ['login'],
    defaultModels: ['default'],
    description: 'Alibaba Qoder CLI agent.',
    website: 'https://qoder.com/download',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'trae-cli',
    label: 'Trae CLI',
    bin: 'traecli',
    icon: 'trae',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp', 'serve'],
    acpFallbacks: [['acp']],
    defaultModels: ['default'],
    description: 'ByteDance Trae CLI agent.',
    website: 'https://www.volcengine.com/docs/86677/2227861?lang=zh',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'mimo',
    label: 'MiMo Code',
    bin: 'mimo',
    icon: 'mimo',
    supportsMcp: true,
    discovery: 'lines',
    modelArgs: ['models'],
    acpArgs: ['acp'],
    modelFlag: '--model',
    defaultModels: ['default'],
    description: 'Xiaomi MiMo Code CLI agent.',
    website: 'https://mimo.ai',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'aider',
    label: 'Aider',
    bin: 'aider',
    icon: 'aider',
    supportsMcp: false,
    discovery: 'lines',
    modelArgs: ['--list-models', ''],
    modelFlag: '--model',
    defaultModels: ['default'],
    description: 'Aider AI pair programming CLI.',
    website: 'https://aider.chat/docs/install.html',
    loginHint: 'Configure using the official Aider guide',
  },
  {
    id: 'atomcode',
    label: 'AtomCode',
    bin: 'atomcode',
    icon: 'atomcode',
    supportsMcp: true,
    discovery: 'lines',
    modelArgs: ['models'],
    acpArgs: ['acp'],
    modelFlag: '--model',
    loginArgs: ['login'],
    defaultModels: ['default'],
    description: 'AtomCode CLI agent.',
    website: 'https://atomcode.atomgit.com/docs/en/quickstart.html',
    loginHint: 'Run `atomcode login` in your terminal',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek TUI',
    bin: 'deepseek',
    binAliases: ['codewhale'],
    icon: 'deepseek',
    supportsMcp: true,
    discovery: 'help',
    acpArgs: ['acp'],
    modelFlag: '--model',
    defaultModels: ['default'],
    description: 'DeepSeek TUI / CodeWhale CLI agent.',
    website: 'https://github.com/Hmbown/CodeWhale',
    loginHint: 'Configure using the official guide',
  },
  {
    id: 'reasonix',
    label: 'DeepSeek Reasonix',
    bin: 'reasonix',
    icon: 'deepseek',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    modelFlag: '--model',
    defaultModels: ['default'],
    description: 'DeepSeek Reasonix CLI agent.',
    website: 'https://github.com/esengine/DeepSeek-Reasonix',
    loginHint: 'Configure using the official guide',
  },
  {
    id: 'openclaude',
    label: 'OpenClaude',
    bin: 'openclaude',
    icon: 'claude-code',
    supportsMcp: true,
    discovery: 'claude',
    modelFlag: '--model',
    defaultModels: ['sonnet', 'opus', 'haiku'],
    description: 'OpenClaude CLI agent.',
    website: 'https://openclaude.gitlawb.com/',
    loginHint: 'Sign in on first launch',
  },
  {
    id: 'cline',
    label: 'Cline',
    bin: 'cline',
    icon: 'cline',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['--acp'],
    defaultModels: ['default'],
    description: 'Cline CLI agent.',
    website: 'https://github.com/cline/cline',
    loginHint: 'Configure using the official Cline guide',
  },
  {
    id: 'bob',
    label: 'IBM Bob',
    bin: 'bob',
    icon: 'bob',
    supportsMcp: true,
    discovery: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['default'],
    description: 'IBM Bob CLI agent.',
    website: 'https://www.ibm.com/products/bob',
    loginHint: 'Sign in on first launch',
  },
];

export function resolveAgentIdAlias(agentId: string): string {
  const norm = (agentId || '').trim().toLowerCase();
  if (norm === 'antigravity') return 'agy';
  if (norm === 'deepseek-harness') return 'dsh';
  if (!norm || norm === 'builtin' || norm === 'native' || norm === 'opentv' || norm === 'opentv-native') {
    return 'opentv-native';
  }
  return agentId;
}

export function getBuiltinAgentDef(agentId: string): BuiltinAgentDef | undefined {
  const resolved = resolveAgentIdAlias(agentId);
  return BUILTIN_LOCAL_AGENTS.find((a) => a.id === resolved);
}

// ==================== Windows Shim & Process Helpers ====================

export function adoptAgentProcess<T extends ChildProcess>(
  child: T,
  spawnOptions: AgentInvocation['spawnOptions'],
): T {
  if (!spawnOptions?.windowsVerbatimArguments || process.platform !== 'win32') return child;
  return adoptWindowsProcessTree(child);
}

function adoptWindowsProcessTree<T extends ChildProcess>(child: T): T {
  const kill = child.kill.bind(child);
  child.kill = ((signal?: NodeJS.Signals | number) => {
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 5_000,
        });
        return true;
      } catch {
        // Fallback to standard kill
      }
    }
    return kill(signal);
  }) as T['kill'];
  return child;
}

// ==================== Binary Search ====================

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function resolveCliBinary(bin: string, aliases: string[] = []): Promise<string | null> {
  const names = [bin, ...aliases];
  const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const name of names) {
    const envOverride = process.env[`${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_BIN`];
    if (envOverride && (await isExecutableFile(envOverride))) return envOverride;
    if (path.isAbsolute(name) && (await isExecutableFile(name))) {
      return name;
    }
  }

  const dirs = searchDirs(process.env);
  for (const name of names) {
    for (const dir of dirs) {
      for (const suffix of suffixes) {
        const full = path.join(dir, name + suffix);
        if (await isExecutableFile(full)) {
          return full;
        }
      }
    }
  }
  return null;
}

async function resolveCompanionBin(primaryBin: string, companionName: string): Promise<string | null> {
  const dir = path.dirname(primaryBin);
  for (const suffix of process.platform === 'win32' ? ['.exe', '.cmd'] : ['']) {
    const sibling = path.join(dir, companionName + suffix);
    if (await isExecutableFile(sibling)) return sibling;
  }
  return resolveCliBinary(companionName);
}

// ==================== Probe Parsers & Protocol Probers ====================

function spawnProbe(command: AgentInvocation, cwd?: string) {
  const env = buildExternalAgentEnv(process.env, undefined, command.spawnOptions?.env);
  ensureMacOsIsolatedKeychain(env.HOME, { baseEnv: env });
  const child = spawn(command.bin, command.args, {
    ...command.spawnOptions, env, cwd, detached: process.platform !== 'win32', windowsHide: true,
  });
  if (!child.pid) {
    child.once('error', () => {});
    throw new Error('Could not start Agent model discovery');
  }
  return process.platform === 'win32' ? adoptWindowsProcessTree(child) : child;
}

function stopProbe(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  if (signal === 'SIGKILL') for (const stream of child.stdio) stream?.destroy();
  if (process.platform === 'win32') return child.kill(signal);
  try {
    process.kill(-child.pid, signal);
  } catch {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  }
}

type SafeExecResult = { ok: boolean; text: string; timedOut?: boolean; aborted?: boolean };

async function safeExec(
  bin: string,
  args: string[],
  timeoutMs = PROBE_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<SafeExecResult> {
  if (signal?.aborted) {
    return { ok: false, text: '', aborted: true };
  }
  try {
    const command = await agentInvocation(bin, args, { allowShell: true });
    if (signal?.aborted) {
      return { ok: false, text: '', aborted: true };
    }
    return await new Promise((resolve) => {
      const child = spawnProbe(command);
      let failed = false;
      let timedOut = false;
      let aborted = false;
      const terminate = (reason?: 'timeout' | 'abort') => {
        if (failed) return;
        failed = true;
        if (reason === 'timeout') timedOut = true;
        if (reason === 'abort') aborted = true;
        stopProbe(child, 'SIGKILL');
      };
      const onAbort = () => terminate('abort');
      if (signal) {
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
      const timer = setTimeout(() => terminate('timeout'), timeoutMs);
      const collect = (stream: NodeJS.ReadableStream) => {
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) return terminate();
          chunks.push(chunk);
        });
        return () => Buffer.concat(chunks).toString();
      };
      const stdout = collect(child.stdout);
      const stderr = collect(child.stderr);
      child.once('error', () => terminate());
      child.once('close', code => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve({
          ok: !failed && code === 0,
          text: `${stdout()}\n${stderr()}`.trim(),
          ...(timedOut ? { timedOut: true } : {}),
          ...(aborted ? { aborted: true } : {}),
        });
      });
    });
  } catch {
    return { ok: false, text: '', ...(signal?.aborted ? { aborted: true } : {}) };
  }
}

const stripAnsi = (value: string) =>
  value
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');

const cleanTerminalLines = (raw: string) =>
  stripAnsi(raw)
    .split('\n')
    .map((line) => (line.includes('\r') ? line.split('\r').pop()! : line).trim());

function parseVersion(text: string): string | undefined {
  return stripAnsi(text).match(/\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)\b/i)?.[1];
}

export const validModelId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+[\] -]{0,199}$/.test(value);

const validReasoningToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/.test(value);

export function deepSeekAcpModelId(value: string): string {
  if (!value.startsWith('[') || value.length > 430) return value;
  try {
    const pair: unknown = JSON.parse(value);
    if (
      Array.isArray(pair) &&
      pair.length === 2 &&
      typeof pair[0] === 'string' &&
      /^[a-z0-9][a-z0-9_.-]*$/i.test(pair[0]) &&
      validModelId(pair[1])
    ) {
      return `${pair[0]}/${pair[1]}`;
    }
  } catch {
    // ignore
  }
  return value;
}

function extractReasoning(value: any): string[] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  let levels: unknown[] | undefined;
  if (Array.isArray(value.reasoning)) levels = value.reasoning;
  else if (Array.isArray(value.supported_reasoning_levels)) {
    levels = value.supported_reasoning_levels.map((r: any) => (typeof r === 'string' ? r : r?.effort));
  } else if (Array.isArray(value.supportedReasoningEfforts)) {
    levels = value.supportedReasoningEfforts.map((r: any) =>
      typeof r === 'string' ? r : r?.reasoningEffort ?? r?.effort,
    );
  } else if (value.supportsEffort !== false && Array.isArray(value.supportedEffortLevels)) {
    levels = value.supportedEffortLevels;
  }
  const cleaned = levels ? [...new Set(levels.filter(validReasoningToken))] : [];
  return cleaned.length ? cleaned : undefined;
}

export function normalizeAgentModels(
  input: unknown[],
  source: AgentModelOption['source'] = 'cli',
): AgentModelOption[] {
  const seen = new Set<string>();
  const names = new Set<string>();
  return input
    .flatMap((value: any): AgentModelOption[] => {
      if (!value) return [];
      if (typeof value === 'object' && (value.visibility === 'hide' || value.hidden === true)) return [];
      const rawId =
        typeof value === 'string' ? value : value.slug ?? value.model ?? value.modelId ?? value.id ?? value.value;
      const id = typeof rawId === 'string' ? rawId.trim() : rawId;
      if (!validModelId(id) || seen.has(id) || id === 'default') return [];
      seen.add(id);
      const title =
        typeof value === 'object' ? value.display_name ?? value.displayName ?? value.name ?? value.label : undefined;
      const baseName = typeof title === 'string' && title.trim() ? title.trim().slice(0, 180) : id;
      const label = names.has(baseName) && baseName !== id ? `${baseName} (${id})`.slice(0, 180) : baseName;
      names.add(baseName);
      const reasoning = extractReasoning(value);
      return [{ id, label, source, ...(reasoning ? { reasoning } : {}) }];
    })
    .slice(0, 1500);
}

const PROSE_LINE_RE =
  /^(?:available\s|loading\b|fetching\b|models(?:\s|:|$)|tip:|note:|warning:|error:|usage:|run\s|please\s|sign in|log in|not logged|no models|total:|showing\s|default model|current model|(?:provider|id|name)\s+|---+|=+)/i;
const STRICT_LINE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+[\]-]{0,199}$/;
const PURE_SEMVER_RE = /^v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/i;

function looksLikeModelToken(id: string): boolean {
  if (!STRICT_LINE_ID_RE.test(id)) return false;
  if (/^https?:/i.test(id) || PURE_SEMVER_RE.test(id)) return false;
  return id.includes('/') || id.includes(':') || /[.-]/.test(id) || id === 'auto';
}

function parseLineModelEntry(rawLine: string): { id: string; label?: string } | null {
  if (!rawLine || /^[-=─━┼|+ ]+$/.test(rawLine) || PROSE_LINE_RE.test(rawLine)) return null;
  const line = rawLine.replace(/^(?:[*•▸►✓✔>]|-(?!-))\s+/, '').trim();
  if (!line || PROSE_LINE_RE.test(line)) return null;

  const columnMatch = line.match(/^(\S+)(?:\t+|\s{2,})(.+)$/);
  if (columnMatch) {
    return looksLikeModelToken(columnMatch[1]) ? { id: columnMatch[1], label: columnMatch[2].trim() } : null;
  }

  const dashMatch = line.match(/^(\S+)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    return looksLikeModelToken(dashMatch[1]) ? { id: dashMatch[1], label: dashMatch[2].trim() } : null;
  }

  const parenMatch = line.match(/^(\S+)\s+\(([^)]+)\)$/);
  if (parenMatch) {
    const [, first, inner] = parenMatch;
    if (looksLikeModelToken(inner) && inner.includes('/')) return { id: inner, label: first };
    return looksLikeModelToken(first) ? { id: first } : null;
  }

  return !/\s/.test(line) && looksLikeModelToken(line) ? { id: line } : null;
}

function parseHelpChoices(text: string): AgentModelOption[] {
  const lines = text.split('\n');
  let block = '';
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)(?:-[a-zA-Z],\s*)?--model\b(.*)$/);
    if (!match) continue;
    const indent = match[1].length;
    const parts = [lines[i]];
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j];
      if (!next.trim()) break;
      const nextIndent = next.match(/^(\s*)/)![1].length;
      if (nextIndent <= indent && /^\s*-/.test(next)) break;
      parts.push(next.trim());
    }
    block = parts.join(' ');
    break;
  }
  const source = block || text;
  const rawChoices =
    source.match(/Currently supported:\s*\(([^)]*)\)/i)?.[1] ??
    source.match(/\(choices:\s*([^)]+)\)/i)?.[1] ??
    source.match(/\[possible values:\s*([^\]]+)\]/i)?.[1] ??
    source.match(/\(options:\s*([^)]+)\)/i)?.[1];
  if (!rawChoices) return [];
  return normalizeAgentModels(
    rawChoices.split(/[,|]/).map((item) => item.trim().replace(/^['"]|['"]$/g, '')),
  );
}

function parseAgentModelsByKind(kind: AgentDiscoveryKind, raw: string): AgentModelOption[] {
  const text = stripAnsi(raw);
  if (kind === 'codex') {
    try {
      const value = JSON.parse(text);
      return normalizeAgentModels(Array.isArray(value) ? value : value.models ?? value.data ?? []);
    } catch {
      return [];
    }
  }
  if (kind === 'help') return parseHelpChoices(text);
  if (kind === 'pi') {
    return normalizeAgentModels(
      cleanTerminalLines(raw).flatMap((line) => {
        if (!line || /^[-=─━┼|+ ]+$/.test(line)) return [];
        const cells = line.split(/\s+/);
        if (cells.length < 2) return [];
        const [provider, model] = cells;
        if (/^provider$/i.test(provider) || /^model$/i.test(model)) return [];
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(provider) || !STRICT_LINE_ID_RE.test(model)) return [];
        return [`${provider}/${model}`];
      }),
    );
  }
  return normalizeAgentModels(
    cleanTerminalLines(raw).flatMap((line) => {
      const entry = parseLineModelEntry(line);
      return entry ? [entry] : [];
    }),
  );
}

function parseAgentAuth(ok: boolean, raw: string): LocalAgentInfo['auth'] {
  try {
    const jsonMatch = /\{[\s\S]*\}/.exec(raw);
    if (jsonMatch) {
      const value = JSON.parse(jsonMatch[0]);
      if (typeof value.loggedIn === 'boolean') return value.loggedIn ? 'ready' : 'missing';
      if (typeof value.authenticated === 'boolean') return value.authenticated ? 'ready' : 'missing';
    }
  } catch {
    // text CLI
  }
  const text = stripAnsi(raw);
  if (
    /not (?:logged in|authenticated)|authentication required|please (?:log|sign) in|no credentials|expired token/i.test(
      text,
    )
  ) {
    return 'missing';
  }
  if (ok && /logged in|authenticated/i.test(text)) return 'ready';
  return 'unknown';
}

function flattenAcpSelectOptions(options: unknown): any[] {
  if (!Array.isArray(options)) return [];
  return options.flatMap((entry: any) =>
    entry && typeof entry === 'object' && 'value' in entry
      ? [entry]
      : Array.isArray(entry?.options)
        ? entry.options
        : [],
  );
}

function isAcpThoughtOption(option: any): boolean {
  if (!option || typeof option !== 'object') return false;
  if (option.category === 'thought_level') return true;
  if (option.category === 'thinking' && option.type === 'select') return true;
  return option.type === 'select' && ['thought_level', 'reasoning_effort', 'thinking'].includes(option.id);
}

function acpMetaReasoning(meta: any): string[] | null | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  if (meta.supportsReasoningEffort === false) return null;
  if (!Array.isArray(meta.reasoningEfforts)) return undefined;
  const values = meta.reasoningEfforts
    .map((level: any) => (typeof level === 'string' ? level : level?.value))
    .filter(validReasoningToken);
  return values.length ? [...new Set<string>(values)] : null;
}

export function extractAcpModels(
  configOptions: unknown,
  availableModels: unknown,
  deepSeekHarness = false,
): AgentModelOption[] {
  const configs = Array.isArray(configOptions) ? configOptions : [];
  const available = Array.isArray(availableModels) ? availableModels : [];
  const modelConfig = configs.find(
    (item: any) => item && (item.category === 'model' || item.id === 'model') && Array.isArray(item.options),
  );
  const configEntries = modelConfig ? flattenAcpSelectOptions(modelConfig.options) : [];
  const rawModels = configEntries.length > 0 ? configEntries : available;
  if (!rawModels.length) return [];

  const thoughtConfig = configs.find(isAcpThoughtOption);
  const sessionEfforts = [
    ...new Set<string>(
      flattenAcpSelectOptions(thoughtConfig?.options)
        .map((o: any) => o?.value)
        .filter(validReasoningToken),
    ),
  ];
  const availableById = new Map<string, any>();
  const availableIdSet = new Set<string>();
  for (const item of available) {
    const id = typeof item === 'string' ? item : item?.modelId ?? item?.id ?? item?.value;
    if (typeof id === 'string') {
      availableById.set(id, item);
      availableIdSet.add(id);
    }
  }

  const hasSuffixVariants =
    configEntries.length > 0 &&
    sessionEfforts.length > 0 &&
    rawModels.some((entry: any) => {
      const id = entry?.value ?? entry?.modelId ?? entry?.id;
      return typeof id === 'string' && sessionEfforts.some((effort) => availableIdSet.has(`${id}-${effort}`));
    });

  const enriched = rawModels.map((entry: any) => {
    if (!entry || typeof entry !== 'object') return entry;
    const id = entry.value ?? entry.modelId ?? entry.id;
    if (typeof id !== 'string') return entry;
    const metaLevels = acpMetaReasoning(entry._meta ?? availableById.get(id)?._meta);
    let reasoning: string[] | undefined;
    if (metaLevels === null) reasoning = undefined;
    else if (metaLevels && metaLevels.length) reasoning = metaLevels;
    else if (hasSuffixVariants) {
      const matched = sessionEfforts.filter((effort) => availableIdSet.has(`${id}-${effort}`));
      if (matched.length) reasoning = matched;
    } else if (sessionEfforts.length) {
      reasoning = sessionEfforts;
    }
    if (deepSeekHarness) {
      const modelId = deepSeekAcpModelId(id);
      if (modelId !== id) {
        const provider = modelId.slice(0, modelId.indexOf('/'));
        const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : modelId;
        return { modelId, name: `${name} (${provider})`, reasoning };
      }
    }
    return reasoning ? { ...entry, reasoning } : entry;
  });

  return normalizeAgentModels(enriched);
}

type NdjsonProbeContext<T> = {
  directory: string;
  send: (payload: unknown) => void;
  done: (value: T) => void;
  fail: (error: Error) => void;
};

function makeTaggedError(message: string, name: 'AbortError' | 'TimeoutError'): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

async function runNdjsonProbe<T>(
  bin: string,
  args: string[] | ((directory: string) => Promise<string[]>),
  timeoutMs: number,
  setup: (ctx: NdjsonProbeContext<T>) => { onMessage: (message: any) => void; onExit?: () => void },
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    throw makeTaggedError('Agent model discovery cancelled', 'AbortError');
  }
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opentv-agent-probe-'));
  try {
    const resolvedArgs = typeof args === 'function' ? await args(directory) : args;
    const command = await agentInvocation(bin, resolvedArgs, { allowShell: true });
    if (signal?.aborted) {
      throw makeTaggedError('Agent model discovery cancelled', 'AbortError');
    }
    return await new Promise<T>((resolve, reject) => {
      const child = spawnProbe(command, directory);
      let finished = false;
      let buffer = '';
      let bytes = 0;

      const terminate = (error?: Error, value?: T) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        stopProbe(child, 'SIGTERM');
        const force = setTimeout(() => stopProbe(child, 'SIGKILL'), 500);
        force.unref();
        const settle = () => {
          clearTimeout(force);
          if (error) reject(error);
          else resolve(value!);
        };
        child.once('close', settle);
      };

      const onAbort = () => terminate(makeTaggedError('Agent model discovery cancelled', 'AbortError'));
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const send = (payload: unknown) => {
        if (!child.stdin.destroyed && child.stdin.writable) {
          child.stdin.write(JSON.stringify(payload) + '\n');
        }
      };

      const timer = setTimeout(
        () => terminate(makeTaggedError('Agent model discovery timed out', 'TimeoutError')),
        timeoutMs,
      );
      timer.unref();
      child.stderr.resume();
      child.stdin.on('error', () => {});
      const hooks = setup({
        directory,
        send,
        done: (value) => terminate(undefined, value),
        fail: (error) => terminate(error),
      });
      child.once('error', () => terminate(new Error('Could not start Agent model discovery')));
      child.once('exit', () => {
        if (hooks.onExit) hooks.onExit();
        terminate(new Error('Agent closed model discovery'));
      });
      child.stdout.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_NDJSON_BYTES) return terminate(new Error('Agent model response is too large'));
        buffer += chunk;
        for (;;) {
          const end = buffer.indexOf('\n');
          if (end < 0) break;
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          try {
            hooks.onMessage(JSON.parse(line));
          } catch {
            // ignore non-JSON diagnostic line
          }
        }
      });
    });
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

function isAcpAuthError(error: any): boolean {
  if (!error || typeof error !== 'object') return false;
  if (error.code === -32000) return true;
  const detail = `${error.message ?? ''} ${error.data?.details ?? ''} ${typeof error.data === 'string' ? error.data : ''}`;
  return /\b(?:auth(?:enticat(?:e|ed|es|ing|ion))?|credentials?|log(?:[\s-]+)?in|sign(?:[\s-]+)?in|unauthorized|unauthenticated)\b/i.test(
    detail,
  );
}

async function discoverAcp(
  bin: string,
  args: string[],
  options: { timeoutMs?: number; clientInfo?: { name: string; version: string }; isolateDeepSeek?: boolean; signal?: AbortSignal } = {},
): Promise<{ models: AgentModelOption[]; auth: LocalAgentInfo['auth']; version?: string }> {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const clientInfo = options.clientInfo ?? { name: 'opentv-model-discovery', version: '1' };
  const buildArgs = async (directory: string) => {
    if (!options.isolateDeepSeek) return args;
    const patchPath = path.join(directory, 'probe-patch.json');
    await writeFile(
      patchPath,
      JSON.stringify([
        { id: 'session-persistence-jsonl', config: { root: path.join(directory, 'sessions') } },
        { id: 'session-projection-cache', disabled: true },
      ]),
    );
    return [...args, '--patch', patchPath];
  };

  return runNdjsonProbe(bin, buildArgs, timeoutMs, (ctx) => {
    let agentVersion: string | undefined;
    let canDeleteSession = false;
    let sessionId: string | undefined;
    let latestConfigOptions: unknown;
    let initialAvailableModels: unknown;
    let sessionCreated = false;
    let deleting = false;
    let deleteResult: { models: AgentModelOption[]; auth: LocalAgentInfo['auth']; version?: string } | undefined;
    let graceTimer: NodeJS.Timeout | undefined;
    let cleanupTimer: NodeJS.Timeout | undefined;

    const clearTimers = () => {
      if (graceTimer) clearTimeout(graceTimer);
      if (cleanupTimer) clearTimeout(cleanupTimer);
    };
    const sendRpc = (id: number, method: string, params: unknown) => ctx.send({ jsonrpc: '2.0', id, method, params });
    const complete = (value: { models: AgentModelOption[]; auth: LocalAgentInfo['auth']; version?: string }) => {
      if (deleting) return;
      clearTimers();
      if (canDeleteSession && sessionId) {
        deleting = true;
        deleteResult = value;
        try {
          sendRpc(3, 'session/delete', { sessionId });
        } catch {
          ctx.done(value);
          return;
        }
        cleanupTimer = setTimeout(() => ctx.done(value), 300);
        cleanupTimer.unref();
        return;
      }
      ctx.done(value);
    };
    const discovered = () => ({
      models: extractAcpModels(latestConfigOptions, initialAvailableModels, options.isolateDeepSeek),
      auth: 'unknown' as const,
      ...(agentVersion ? { version: agentVersion } : {}),
    });

    sendRpc(1, 'initialize', { protocolVersion: 1, clientInfo, clientCapabilities: {} });
    return {
      onExit: () => {
        clearTimers();
        if (deleting && deleteResult) ctx.done(deleteResult);
        else if (sessionCreated) ctx.done(discovered());
      },
      onMessage: (message) => {
        if (deleting && message.id === 3) {
          clearTimers();
          if (deleteResult) ctx.done(deleteResult);
        } else if (message.method && message.id !== undefined) {
          ctx.send({
            jsonrpc: '2.0',
            id: message.id,
            error: { code: -32601, message: 'Discovery does not support client operations' },
          });
        } else if (message.method === 'session/update' && message.params?.update) {
          const update = message.params.update;
          if (update.sessionUpdate === 'config_option_update' && Array.isArray(update.configOptions)) {
            latestConfigOptions = update.configOptions;
            if (
              sessionCreated &&
              extractAcpModels(latestConfigOptions, initialAvailableModels, options.isolateDeepSeek).length > 1
            ) {
              complete(discovered());
            }
          }
        } else if (message.error && (message.id === 1 || message.id === 2)) {
          clearTimers();
          if (isAcpAuthError(message.error)) {
            ctx.done({ models: [], auth: 'missing', ...(agentVersion ? { version: agentVersion } : {}) });
          } else {
            ctx.fail(new Error('Agent could not list models'));
          }
        } else if (message.id === 1) {
          const res = message.result ?? {};
          if (typeof res.agentInfo?.version === 'string' && res.agentInfo.version.trim()) {
            agentVersion = parseVersion(res.agentInfo.version);
          }
          canDeleteSession =
            res.agentCapabilities?.sessionCapabilities?.delete != null ||
            res.agentCapabilities?.session_capabilities?.delete != null;
          sendRpc(2, 'session/new', { cwd: ctx.directory, mcpServers: [] });
        } else if (message.id === 2) {
          sessionCreated = true;
          const result = message.result ?? {};
          if (typeof result.sessionId === 'string') sessionId = result.sessionId;
          if (
            result.configOptions !== undefined &&
            (latestConfigOptions === undefined ||
              extractAcpModels(result.configOptions, undefined, options.isolateDeepSeek).length >
                extractAcpModels(latestConfigOptions, undefined, options.isolateDeepSeek).length)
          ) {
            latestConfigOptions = result.configOptions;
          }
          initialAvailableModels = result.models?.availableModels;
          const initial = extractAcpModels(latestConfigOptions, initialAvailableModels, options.isolateDeepSeek);
          if (initial.length > 1) complete({ models: initial, auth: 'unknown', ...(agentVersion ? { version: agentVersion } : {}) });
          else {
            graceTimer = setTimeout(() => complete(discovered()), ACP_CATALOG_GRACE_MS);
            graceTimer.unref();
          }
        }
      },
    };
  }, options.signal);
}

async function tryAcpCandidates(
  bin: string,
  candidates: string[][],
  options: { timeoutMs?: number; clientInfo?: { name: string; version: string }; isolateDeepSeek?: boolean; signal?: AbortSignal },
): Promise<{
  ok: boolean;
  models: AgentModelOption[];
  auth: LocalAgentInfo['auth'];
  version?: string;
  timedOut?: boolean;
  aborted?: boolean;
}> {
  let anySucceeded = false;
  let anyTimedOut = false;
  let version: string | undefined;
  for (const args of candidates) {
    if (options.signal?.aborted) {
      return { ok: false, models: [], auth: 'unknown', version, aborted: true };
    }
    try {
      const data = await discoverAcp(bin, args, options);
      anySucceeded = true;
      if (data.version && !version) version = data.version;
      if (data.auth === 'missing') return { ok: true, models: [], auth: 'missing', version };
      if (data.models.length > 0) return { ok: true, models: data.models, auth: data.auth, version };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, models: [], auth: 'unknown', version, aborted: true };
      }
      if (err instanceof Error && err.name === 'TimeoutError') {
        anyTimedOut = true;
      }
      // try next variant
    }
  }
  return {
    ok: anySucceeded,
    models: [],
    auth: 'unknown',
    version,
    ...(anyTimedOut ? { timedOut: true } : {}),
  };
}

async function discoverCodexAppServer(
  bin: string,
  timeoutMs = 15_000,
  signal?: AbortSignal,
): Promise<{ models: AgentModelOption[]; auth: LocalAgentInfo['auth'] }> {
  return runNdjsonProbe(bin, ['app-server', '--listen', 'stdio://'], timeoutMs, (ctx) => {
    let pages = 0;
    let requestId = 1;
    const collected: unknown[] = [];
    ctx.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'opentv-model-discovery', version: '1' } },
    });
    return {
      onMessage: (message) => {
        if (message.method && message.id !== undefined) {
          ctx.send({
            jsonrpc: '2.0',
            id: message.id,
            error: { code: -32601, message: 'Discovery does not support client operations' },
          });
        } else if (message.error && message.id !== undefined) {
          if (isAcpAuthError(message.error)) ctx.done({ models: [], auth: 'missing' });
          else ctx.fail(new Error('Codex could not list models'));
        } else if (message.id === 1) {
          ctx.send({ jsonrpc: '2.0', method: 'initialized' });
          requestId = 2;
          ctx.send({ jsonrpc: '2.0', id: requestId, method: 'model/list', params: {} });
        } else if (message.id === requestId && requestId >= 2) {
          const res = message.result ?? {};
          const page = Array.isArray(res.data) ? res.data : Array.isArray(res.models) ? res.models : [];
          collected.push(...page);
          pages += 1;
          if (typeof res.nextCursor === 'string' && res.nextCursor && pages < 10) {
            requestId += 1;
            ctx.send({ jsonrpc: '2.0', id: requestId, method: 'model/list', params: { cursor: res.nextCursor } });
          } else {
            ctx.done({ models: normalizeAgentModels(collected), auth: 'unknown' });
          }
        }
      },
    };
  }, signal);
}

function claudeModelLabel(info: any): string {
  const display = typeof info.displayName === 'string' ? info.displayName.trim() : '';
  const descHead = typeof info.description === 'string' ? info.description.split(' · ')[0]?.trim() ?? '' : '';
  if (display && descHead && descHead.toLowerCase().startsWith(display.toLowerCase()) && descHead.length <= 80) {
    return descHead;
  }
  if (display) return display;
  if (typeof info.resolvedModel === 'string' && info.resolvedModel.trim()) return info.resolvedModel.trim();
  return String(info.value ?? '');
}

async function discoverClaudeModels(
  bin: string,
  timeoutMs = 12_000,
  signal?: AbortSignal,
): Promise<{ models: AgentModelOption[]; version?: string }> {
  const args = [
    '--print',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--verbose',
    '--setting-sources',
    'user',
    '--settings',
    JSON.stringify({ disableAllHooks: true }),
    '--mcp-config',
    JSON.stringify({ mcpServers: {} }),
    '--no-session-persistence',
  ];
  return runNdjsonProbe(bin, args, timeoutMs, (ctx) => {
    ctx.send({ type: 'control_request', request_id: 'init-1', request: { subtype: 'initialize' } });
    return {
      onMessage: (message) => {
        if (message.type !== 'control_response' || message.response?.request_id !== 'init-1') return;
        if (message.response.subtype !== 'success') return ctx.fail(new Error('Claude initialize failed'));
        const payload = message.response.response ?? {};
        const rawList = Array.isArray(payload.models) ? payload.models : [];
        const mapped = rawList
          .filter((item: any) => item && typeof item.value === 'string' && item.value.trim() !== 'default')
          .map((item: any) => ({
            id: item.value.trim(),
            label: claudeModelLabel(item),
            supportsEffort: item.supportsEffort,
            supportedEffortLevels: item.supportedEffortLevels,
          }));
        const version =
          typeof payload.claude_code_version === 'string' ? parseVersion(payload.claude_code_version) : undefined;
        ctx.done({ models: normalizeAgentModels(mapped, 'cli'), ...(version ? { version } : {}) });
      },
    };
  }, signal);
}

function piModelReasoning(model: any): string[] | undefined {
  if (!model || model.reasoning !== true) return undefined;
  const map = model.thinkingLevelMap && typeof model.thinkingLevelMap === 'object' ? model.thinkingLevelMap : undefined;
  const levels = PI_THINKING_LEVELS.filter((level) => {
    const mapped = map?.[level];
    if (mapped === null) return false;
    if (level === 'xhigh' || level === 'max') return mapped !== undefined;
    return true;
  });
  return levels.length ? [...levels] : undefined;
}

async function discoverPiRpc(bin: string, timeoutMs = 15_000, signal?: AbortSignal): Promise<{ models: AgentModelOption[] }> {
  return runNdjsonProbe(bin, ['--mode', 'rpc', '--no-session'], timeoutMs, (ctx) => {
    ctx.send({ id: 'models-1', type: 'get_available_models' });
    return {
      onMessage: (message) => {
        if (message.type !== 'response' || message.command !== 'get_available_models') return;
        if (message.success === false) return ctx.fail(new Error('Pi could not list models'));
        const list = Array.isArray(message.data?.models) ? message.data.models : [];
        const mapped = list.flatMap((model: any) => {
          const provider = typeof model?.provider === 'string' ? model.provider.trim() : '';
          const id = typeof model?.id === 'string' ? model.id.trim() : '';
          if (!provider || !id) return [];
          const slug = `${provider}/${id}`;
          const reasoning = piModelReasoning(model);
          return [
            {
              id: slug,
              label: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : slug,
              ...(reasoning ? { reasoning } : {}),
            },
          ];
        });
        ctx.done({ models: normalizeAgentModels(mapped) });
      },
    };
  }, signal);
}

async function qwenModels(): Promise<AgentModelOption[]> {
  const file = process.env.QWEN_SETTINGS_FILE || path.join(os.homedir(), '.qwen/settings.json');
  try {
    const info = await stat(file);
    if (info.size > 1024 * 1024) return [];
    const value = JSON.parse(await readFile(file, 'utf8'));
    const entries = Object.values(value.modelProviders ?? {}).flatMap((list: any) =>
      Array.isArray(list) ? list.map((item) => ({ id: item.id, label: item.name })) : [],
    );
    if (typeof value.model === 'string') entries.push({ id: value.model, label: value.model });
    else if (value.model?.name) entries.push({ id: value.model.name, label: value.model.name });
    return normalizeAgentModels(entries);
  } catch {
    return [];
  }
}

async function vibeConfigModels(): Promise<AgentModelOption[]> {
  const home = process.env.VIBE_HOME || path.join(os.homedir(), '.vibe');
  const file = path.join(home, 'config.toml');
  try {
    const info = await stat(file);
    if (info.size > 1024 * 1024) return [];
    const text = await readFile(file, 'utf8');
    const entries: Array<{ id: string; label?: string }> = [];
    let inModel = false;
    let current: { name?: string; alias?: string } = {};
    const flush = () => {
      const id = current.alias || current.name;
      if (id) entries.push({ id, label: current.name || id });
      current = {};
    };
    for (const rawLine of text.split('\n')) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      if (line === '[[models]]') {
        if (inModel) flush();
        inModel = true;
        continue;
      }
      if (line.startsWith('[')) {
        if (inModel) {
          flush();
          inModel = false;
        }
        continue;
      }
      const kv = line.match(/^([a-zA-Z0-9_]+)\s*=\s*"([^"]+)"$/);
      if (!kv) continue;
      if (inModel) {
        if (kv[1] === 'name') current.name = kv[2];
        else if (kv[1] === 'alias') current.alias = kv[2];
      } else if (kv[1] === 'active_model') {
        entries.push({ id: kv[2], label: kv[2] });
      }
    }
    if (inModel) flush();
    return normalizeAgentModels(entries);
  } catch {
    return [];
  }
}

function parseAmpAgentOptions(raw: string): AgentModelOption[] {
  try {
    const value = JSON.parse(stripAnsi(raw));
    const list = Array.isArray(value) ? value : value.models ?? value.options?.models ?? [];
    return normalizeAgentModels(Array.isArray(list) ? list : []);
  } catch {
    return [];
  }
}

function mergeModels(...lists: AgentModelOption[][]): AgentModelOption[] {
  const seen = new Set<string>();
  const merged: AgentModelOption[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

function antigravityAcpClientInfo(version?: string): { name: string; version: string } {
  const match = version?.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (match) {
    const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (major < 1 || (major === 1 && (minor < 5 || (minor === 5 && patch < 1)))) {
      return { name: 'zed', version: '0.0.0' };
    }
  }
  return { name: 'opentv-model-discovery', version: '1' };
}

// ==================== Disk & Memory Cache ====================

type PersistedDiscoveryEntry = {
  bin: string;
  version?: string;
  auth?: LocalAgentInfo['auth'];
  probeState?: LocalAgentProbeState;
  discoveryError?: string;
  modelItems: AgentModelOption[];
  modelFlag?: string;
  effortFlag?: string;
  checkedAt?: string;
  connectedAt?: string;
};

type PendingInspectEntry = {
  promise: Promise<LocalAgentInfo>;
  controller: AbortController;
  waiters: number;
};

let cachedAgents: {
  fetchedAt: number;
  agents: LocalAgentInfo[];
  binMap: Map<string, string>;
} | null = null;
let inFlightFast: Promise<LocalAgentInfo[]> | null = null;
let inFlightRefresh: Promise<LocalAgentInfo[]> | null = null;
const pendingInspect = new Map<string, PendingInspectEntry>();
const pendingDiscovery = new Set<Promise<unknown>>();

function trackDiscovery<T>(run: Promise<T>): Promise<T> {
  pendingDiscovery.add(run);
  const remove = () => pendingDiscovery.delete(run);
  void run.then(remove, remove);
  return run;
}

export async function waitForAgentDiscoveryIdle(): Promise<void> {
  while (pendingDiscovery.size || pendingInspect.size) {
    await Promise.allSettled([
      ...pendingDiscovery,
      ...[...pendingInspect.values()].map((entry) => entry.promise),
    ]);
  }
}

function getDiscoveryCachePath(): string {
  return path.join(path.dirname(getOpenTvConfigPath()), 'agent-discovery-cache.json');
}

async function readDiskCache(): Promise<Record<string, PersistedDiscoveryEntry>> {
  try {
    const raw = await readFile(getDiscoveryCachePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeDiskCacheEntry(id: string, entry: PersistedDiscoveryEntry): Promise<void> {
  try {
    const current = await readDiskCache();
    current[id] = entry;
    await writeJsonAtomic(getDiscoveryCachePath(), current);
  } catch {
    // ignore disk cache write failure
  }
}

export function clearAgentDiscoveryCache(): void {
  cachedAgents = null;
  inFlightFast = null;
  inFlightRefresh = null;
}

function resolvePersistedProbeState(entry: PersistedDiscoveryEntry): LocalAgentProbeState {
  if (entry.probeState) return entry.probeState;
  if (entry.discoveryError) return 'failed';
  if (entry.auth === 'missing') return 'auth_required';
  return 'ready';
}

function isFreshDiskEntry(entry: PersistedDiscoveryEntry | undefined, binPath: string): entry is PersistedDiscoveryEntry {
  if (!entry || entry.bin !== binPath || !entry.checkedAt) return false;
  const age = Date.now() - Date.parse(entry.checkedAt);
  return Number.isFinite(age) && age >= 0 && age <= DISCOVERY_CACHE_TTL_MS;
}

async function readCustomAgentsFromConfig(): Promise<CustomAgentConfig[]> {
  try {
    const raw = await readFile(getOpenTvConfigPath(), 'utf8');
    const parsed = JSON.parse(raw) as { customAgents?: CustomAgentConfig[] };
    return Array.isArray(parsed?.customAgents) ? parsed.customAgents : [];
  } catch {
    return [];
  }
}

// ==================== Probing Built-in & Custom Agents ====================

type ProbeExecutionOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

async function probeBuiltinAgent(
  def: BuiltinAgentDef,
  probeModels: boolean,
  diskEntry?: PersistedDiscoveryEntry,
  probeOptions?: ProbeExecutionOptions,
): Promise<{ info: LocalAgentInfo; binPath: string | null }> {
  const binPath = await resolveCliBinary(def.bin, def.binAliases);
  const baseDefaultItems: AgentModelOption[] = def.defaultModels
    .filter((id) => def.id === 'dsh' || id !== 'default')
    .map((id) => ({ id, label: id, source: 'alias' as const }));

  if (!binPath) {
    return {
      binPath: null,
      info: {
        id: def.id,
        label: def.label,
        bin: def.bin,
        icon: def.icon,
        installed: false,
        auth: 'missing',
        models: def.defaultModels,
        modelItems: baseDefaultItems,
        supportsMcp: def.supportsMcp,
        discovery: def.discovery,
        ...(def.acpArgs ? { acpArgs: def.acpArgs } : {}),
        ...(def.acpFallbacks ? { acpFallbacks: def.acpFallbacks } : {}),
        ...(def.acpBin ? { acpBin: def.acpBin } : {}),
        ...(def.modelFlag ? { modelFlag: def.modelFlag } : {}),
        description: def.description,
        website: def.website,
        ...(def.loginHint ? { loginHint: def.loginHint } : {}),
      },
    };
  }

  // Static discovery mode: executable path + fresh disk cache only — never spawn any third-party CLI.
  if (!probeModels) {
    if (isFreshDiskEntry(diskEntry, binPath)) {
      const modelItems = def.id !== 'dsh' && diskEntry.modelItems.length ? diskEntry.modelItems : baseDefaultItems;
      const probeState = resolvePersistedProbeState(diskEntry);
      return {
        binPath,
        info: {
          id: def.id,
          label: def.label,
          bin: binPath,
          icon: def.icon,
          installed: true,
          version: diskEntry.version,
          auth: diskEntry.auth ?? 'unknown',
          probeState,
          models: modelItems.length ? modelItems.map((m) => m.id) : def.defaultModels,
          modelItems,
          supportsMcp: def.supportsMcp,
          discovery: def.discovery,
          ...(def.acpArgs ? { acpArgs: def.acpArgs } : {}),
          ...(def.acpFallbacks ? { acpFallbacks: def.acpFallbacks } : {}),
          ...(def.acpBin ? { acpBin: def.acpBin } : {}),
          modelFlag: diskEntry.modelFlag ?? def.modelFlag,
          effortFlag: diskEntry.effortFlag,
          checkedAt: diskEntry.checkedAt,
          ...(diskEntry.connectedAt ? { connectedAt: diskEntry.connectedAt } : {}),
          ...(diskEntry.discoveryError ? { discoveryError: diskEntry.discoveryError } : {}),
          description: def.description,
          website: def.website,
          ...(def.loginHint ? { loginHint: def.loginHint } : {}),
        },
      };
    }

    return {
      binPath,
      info: {
        id: def.id,
        label: def.label,
        bin: binPath,
        icon: def.icon,
        installed: true,
        auth: 'unknown',
        probeState: 'unchecked',
        models: def.defaultModels,
        modelItems: baseDefaultItems,
        supportsMcp: def.supportsMcp,
        discovery: def.discovery,
        ...(def.acpArgs ? { acpArgs: def.acpArgs } : {}),
        ...(def.acpFallbacks ? { acpFallbacks: def.acpFallbacks } : {}),
        ...(def.acpBin ? { acpBin: def.acpBin } : {}),
        ...(def.modelFlag ? { modelFlag: def.modelFlag } : {}),
        description: def.description,
        website: def.website,
        ...(def.loginHint ? { loginHint: def.loginHint } : {}),
      },
    };
  }

  const signal = probeOptions?.signal;
  const probeTimeout = probeOptions?.timeoutMs ?? PROBE_TIMEOUT_MS;
  const shortTimeout = Math.min(probeTimeout, 6_000);
  const helpTimeout = Math.min(probeTimeout, 5_000);
  const checkedAt = new Date().toISOString();
  const versionPromise = safeExec(binPath, ['--version'], probeTimeout, signal);
  let auth: LocalAgentInfo['auth'] = 'unknown';
  let modelItems: AgentModelOption[] = [...baseDefaultItems];
  let version: string | undefined;
  let modelFlag = def.modelFlag;
  let effortFlag: string | undefined;
  let discoveryError: string | undefined;
  let anyProbedOk = false;
  let anyTimedOut = false;
  let anyAborted = Boolean(signal?.aborted);

  const noteExec = (res: SafeExecResult | null | undefined) => {
    if (!res) return;
    if (res.ok) anyProbedOk = true;
    if (res.timedOut) anyTimedOut = true;
    if (res.aborted) anyAborted = true;
  };
  const noteProbeError = (err: unknown) => {
    if (err instanceof Error && err.name === 'AbortError') anyAborted = true;
    else if (err instanceof Error && err.name === 'TimeoutError') anyTimedOut = true;
  };

  const authArgs =
    def.id === 'codex'
      ? ['login', 'status']
      : def.id === 'claude' || def.id === 'openclaude'
        ? ['auth', 'status']
        : def.id === 'cursor-agent'
          ? ['status']
          : undefined;
  const authPromise = authArgs ? safeExec(binPath, authArgs, probeTimeout, signal) : Promise.resolve(null);

  if (def.id === 'dsh') {
    const [verRes, help] = await Promise.all([
      versionPromise,
      safeExec(binPath, ['--profile', 'headless', '--help'], Math.min(probeTimeout, 4_000), signal),
    ]);
    noteExec(verRes);
    noteExec(help);
    version = parseVersion(verRes.text);
    if (/MISSING_CREDENTIAL/i.test(help.text)) auth = 'missing';
  } else {
    const helpPromise = safeExec(binPath, [...(def.startArgs ?? []), '--help'], helpTimeout, signal);
    const applyHelp = (help: SafeExecResult) => {
      noteExec(help);
      const hasHelp = help.ok || (Boolean(help.text) && /\b(?:usage|options|flags|commands)\b/i.test(help.text));
      if (hasHelp) {
        anyProbedOk = true;
        modelFlag = /(?:^|\s)--model\b/.test(help.text) ? '--model' : def.modelFlag;
        effortFlag = /(?:^|\s)--effort\b/.test(help.text) ? '--effort' : undefined;
      }
      return hasHelp;
    };

    try {
      if (def.id === 'codex') {
        const [verRes, authRes, codexRes] = await Promise.all([
          versionPromise,
          authPromise,
          discoverCodexAppServer(binPath, Math.min(probeTimeout, 15_000), signal).catch((err) => {
            noteProbeError(err);
            return null;
          }),
        ]);
        noteExec(verRes);
        noteExec(authRes);
        version = parseVersion(verRes.text);
        if (authRes) auth = parseAgentAuth(authRes.ok, authRes.text);
        if (codexRes) {
          anyProbedOk = true;
          if (codexRes.auth === 'missing') auth = 'missing';
          else if (codexRes.models.length > 0) modelItems = codexRes.models;
        }
        if ((!codexRes || codexRes.models.length === 0) && !anyAborted && !signal?.aborted) {
          const fallback = await safeExec(binPath, ['debug', 'models'], Math.min(probeTimeout, 8_000), signal);
          noteExec(fallback);
          if (fallback.ok) {
            const parsed = parseAgentModelsByKind('codex', fallback.text);
            if (parsed.length > 0) modelItems = parsed;
          }
        }
        const help = await helpPromise;
        applyHelp(help);
      } else if (def.id === 'claude' || def.id === 'openclaude') {
        const [verRes, authRes, claudeRes, help] = await Promise.all([
          versionPromise,
          authPromise,
          discoverClaudeModels(binPath, Math.min(probeTimeout, 12_000), signal).catch((err) => {
            noteProbeError(err);
            return null;
          }),
          helpPromise,
        ]);
        noteExec(verRes);
        noteExec(authRes);
        version = claudeRes?.version || parseVersion(verRes.text);
        if (authRes) auth = parseAgentAuth(authRes.ok, authRes.text);
        applyHelp(help);
        if (claudeRes?.models.length) {
          anyProbedOk = true;
          modelItems = claudeRes.models;
        } else {
          modelItems = normalizeAgentModels(['sonnet', 'opus', 'haiku'], 'alias');
        }
      } else if (def.discovery === 'acp') {
        const verRes = await versionPromise;
        noteExec(verRes);
        version = parseVersion(verRes.text);
        const acpOptions = {
          timeoutMs: probeTimeout,
          signal,
          ...(def.id === 'agy' ? { clientInfo: antigravityAcpClientInfo(version) } : {}),
          ...(def.id === 'deepseek-harness' ? { isolateDeepSeek: true } : {}),
        };
        const candidates = [def.acpArgs ?? ['acp'], ...(def.acpFallbacks ?? [])];
        const [acp, help, authRes] = await Promise.all([
          tryAcpCandidates(binPath, candidates, acpOptions),
          helpPromise,
          authPromise,
        ]);
        if (acp.ok) anyProbedOk = true;
        if (acp.timedOut) anyTimedOut = true;
        if (acp.aborted) anyAborted = true;
        noteExec(authRes);
        if (!version && acp.version) version = acp.version;
        const hasHelp = applyHelp(help);
        if (authRes) auth = parseAgentAuth(authRes.ok, authRes.text);
        if (acp.auth === 'missing') {
          auth = 'missing';
        } else if (acp.models.length > 0) {
          modelItems = acp.models;
          if (auth === 'unknown') auth = 'ready';
        } else if (!anyAborted && !signal?.aborted) {
          if (def.modelArgs) {
            const data = await safeExec(binPath, def.modelArgs, shortTimeout, signal);
            noteExec(data);
            const parsed = parseAgentModelsByKind('lines', data.text);
            if (parsed.length > 0) {
              modelItems = parsed;
              if (auth === 'unknown') auth = 'ready';
            } else if (/not logged in|sign in|unauthorized/i.test(data.text)) {
              auth = 'missing';
            }
          }
          if (modelItems.length === baseDefaultItems.length && hasHelp) {
            const fromHelp = parseAgentModelsByKind('help', help.text);
            if (fromHelp.length > 0) modelItems = fromHelp;
          }
        }
      } else if (def.discovery === 'pi') {
        const [verRes, piRes, help] = await Promise.all([
          versionPromise,
          discoverPiRpc(binPath, Math.min(probeTimeout, 15_000), signal).catch((err) => {
            noteProbeError(err);
            return null;
          }),
          helpPromise,
        ]);
        noteExec(verRes);
        version = parseVersion(verRes.text);
        applyHelp(help);
        if (piRes?.models.length) {
          anyProbedOk = true;
          modelItems = piRes.models;
        } else if (def.modelArgs && !anyAborted && !signal?.aborted) {
          const data = await safeExec(binPath, def.modelArgs, shortTimeout, signal);
          noteExec(data);
          const parsed = parseAgentModelsByKind('pi', data.text);
          if (parsed.length) modelItems = parsed;
        }
      } else if (def.discovery === 'qwen') {
        const [verRes, local, acp, help] = await Promise.all([
          versionPromise,
          qwenModels(),
          def.acpArgs
            ? tryAcpCandidates(binPath, [def.acpArgs], { timeoutMs: probeTimeout, signal })
            : Promise.resolve({ ok: false, models: [], auth: 'unknown' as const }),
          helpPromise,
        ]);
        noteExec(verRes);
        if (acp.ok) anyProbedOk = true;
        if ('timedOut' in acp && acp.timedOut) anyTimedOut = true;
        if ('aborted' in acp && acp.aborted) anyAborted = true;
        version = parseVersion(verRes.text);
        applyHelp(help);
        if (acp.auth === 'missing' && !local.length) auth = 'missing';
        const merged = mergeModels(acp.models, local);
        if (merged.length) {
          anyProbedOk = true;
          modelItems = merged;
        }
      } else if (def.discovery === 'vibe') {
        const verRes = await versionPromise;
        noteExec(verRes);
        version = parseVersion(verRes.text);
        const acpBin = def.acpBin ? await resolveCompanionBin(binPath, def.acpBin) : null;
        const [acp, local, help] = await Promise.all([
          acpBin
            ? tryAcpCandidates(acpBin, [def.acpArgs ?? []], { timeoutMs: probeTimeout, signal })
            : Promise.resolve({ ok: false, models: [], auth: 'unknown' as const }),
          vibeConfigModels(),
          helpPromise,
        ]);
        if (acp.ok) anyProbedOk = true;
        if ('timedOut' in acp && acp.timedOut) anyTimedOut = true;
        if ('aborted' in acp && acp.aborted) anyAborted = true;
        applyHelp(help);
        if (acp.auth === 'missing') auth = 'missing';
        const merged = mergeModels(acp.models, local);
        if (merged.length) {
          anyProbedOk = true;
          modelItems = merged;
        }
      } else if (def.discovery === 'amp') {
        const verRes = await versionPromise;
        noteExec(verRes);
        version = parseVersion(verRes.text);
        const acpBin = def.acpBin ? await resolveCompanionBin(binPath, def.acpBin) : null;
        const [acp, help] = await Promise.all([
          acpBin
            ? tryAcpCandidates(acpBin, [def.acpArgs ?? []], { timeoutMs: probeTimeout, signal })
            : Promise.resolve({ ok: false, models: [], auth: 'unknown' as const }),
          helpPromise,
        ]);
        if (acp.ok) anyProbedOk = true;
        if ('timedOut' in acp && acp.timedOut) anyTimedOut = true;
        if ('aborted' in acp && acp.aborted) anyAborted = true;
        applyHelp(help);
        if (acp.auth === 'missing') auth = 'missing';
        if (acp.models.length) {
          modelItems = acp.models;
        } else if (!anyAborted && !signal?.aborted) {
          const opts = await safeExec(binPath, ['plugins', 'show-agent-options', '--json'], shortTimeout, signal);
          noteExec(opts);
          const parsed = opts.ok ? parseAmpAgentOptions(opts.text) : parseAgentModelsByKind('help', help.text);
          if (parsed.length) modelItems = parsed;
        }
      } else {
        const [verRes, authRes, help, lineRes] = await Promise.all([
          versionPromise,
          authPromise,
          helpPromise,
          def.modelArgs ? safeExec(binPath, def.modelArgs, shortTimeout, signal) : Promise.resolve({ ok: false, text: '' }),
        ]);
        noteExec(verRes);
        noteExec(authRes);
        noteExec(lineRes);
        version = parseVersion(verRes.text);
        if (authRes) auth = parseAgentAuth(authRes.ok, authRes.text);
        const hasHelp = applyHelp(help);
        const lineModels = def.modelArgs ? parseAgentModelsByKind(def.discovery, lineRes.text) : [];
        if (lineModels.length > 0) {
          modelItems = lineModels;
          if (auth === 'unknown') auth = 'ready';
        } else if (def.acpArgs && !anyAborted && !signal?.aborted && (!hasHelp || /\bacp\b/i.test(help.text))) {
          const acp = await tryAcpCandidates(binPath, [def.acpArgs], { timeoutMs: probeTimeout, signal });
          if (acp.ok) anyProbedOk = true;
          if (acp.timedOut) anyTimedOut = true;
          if (acp.aborted) anyAborted = true;
          if (acp.auth === 'missing') auth = 'missing';
          else if (acp.models.length > 0) {
            modelItems = acp.models;
            if (auth === 'unknown') auth = 'ready';
          }
        }
        if (modelItems.length === baseDefaultItems.length && hasHelp) {
          const fromHelp = parseAgentModelsByKind('help', help.text);
          if (fromHelp.length > 0) modelItems = fromHelp;
        }
      }
    } catch (err) {
      noteProbeError(err);
      discoveryError = anyAborted
        ? 'Agent check was cancelled. Retry manually when ready.'
        : anyTimedOut
          ? 'Agent check timed out. Retry manually when ready.'
          : 'Could not discover models. Sign in or update the Agent, then retry manually.';
    }
  }

  let probeState: LocalAgentProbeState;
  const discoveredAnyModels = modelItems.length > baseDefaultItems.length || modelItems.some((m) => m.source !== 'alias');
  if (anyAborted || signal?.aborted) {
    probeState = 'failed';
    discoveryError = 'Agent check was cancelled. Retry manually when ready.';
  } else if (auth === 'missing') {
    probeState = 'auth_required';
    discoveryError = undefined;
  } else if (discoveryError) {
    probeState = 'failed';
  } else if (anyTimedOut && !discoveredAnyModels && auth !== 'ready') {
    probeState = 'failed';
    discoveryError = 'Agent check timed out. Retry manually when ready.';
  } else if (!anyProbedOk && !version && !discoveredAnyModels) {
    probeState = 'failed';
    discoveryError = 'Could not discover models. Sign in or update the Agent, then retry manually.';
  } else {
    probeState = 'ready';
  }

  const connectedAt = probeState === 'ready' ? checkedAt : undefined;

  await writeDiskCacheEntry(def.id, {
    bin: binPath,
    version,
    auth,
    probeState,
    ...(discoveryError ? { discoveryError } : {}),
    modelItems,
    modelFlag,
    effortFlag,
    checkedAt,
    ...(connectedAt ? { connectedAt } : {}),
  });

  const models = modelItems.length > 0 ? modelItems.map((m) => m.id) : [...def.defaultModels];
  return {
    binPath,
    info: {
      id: def.id,
      label: def.label,
      bin: binPath,
      icon: def.icon,
      installed: true,
      version,
      auth,
      probeState,
      models,
      modelItems,
      supportsMcp: def.supportsMcp,
      discovery: def.discovery,
      ...(def.acpArgs ? { acpArgs: def.acpArgs } : {}),
      ...(def.acpFallbacks ? { acpFallbacks: def.acpFallbacks } : {}),
      ...(def.acpBin ? { acpBin: def.acpBin } : {}),
      modelFlag,
      ...(effortFlag ? { effortFlag } : {}),
      checkedAt,
      ...(connectedAt ? { connectedAt } : {}),
      ...(discoveryError ? { discoveryError } : {}),
      description: def.description,
      website: def.website,
      ...(def.loginHint ? { loginHint: def.loginHint } : {}),
    },
  };
}

async function probeCustomAgent(
  custom: CustomAgentConfig,
  probeModels: boolean,
  diskEntry?: PersistedDiscoveryEntry,
  probeOptions?: ProbeExecutionOptions,
): Promise<{ info: LocalAgentInfo; binPath: string | null }> {
  const binPath = await resolveCliBinary(custom.bin);
  const installed = Boolean(binPath);
  const rawModels = custom.models?.length ? custom.models : ['default'];
  const modelItems = normalizeAgentModels(rawModels, 'custom');

  if (!binPath) {
    return {
      binPath: null,
      info: {
        id: custom.id,
        label: custom.label || custom.id,
        bin: custom.bin,
        installed: false,
        auth: 'missing',
        models: rawModels,
        modelItems,
        supportsMcp: custom.supportsMcp ?? false,
        isCustom: true,
        ...(custom.argsTemplate ? { argsTemplate: custom.argsTemplate } : {}),
        ...(custom.description ? { description: custom.description } : {}),
      },
    };
  }

  if (!probeModels) {
    if (isFreshDiskEntry(diskEntry, binPath)) {
      const probeState = resolvePersistedProbeState(diskEntry);
      return {
        binPath,
        info: {
          id: custom.id,
          label: custom.label || custom.id,
          bin: binPath,
          installed: true,
          ...(diskEntry.version ? { version: diskEntry.version } : {}),
          auth: diskEntry.auth ?? 'unknown',
          probeState,
          models: rawModels,
          modelItems,
          supportsMcp: custom.supportsMcp ?? false,
          isCustom: true,
          ...(diskEntry.checkedAt ? { checkedAt: diskEntry.checkedAt } : {}),
          ...(diskEntry.connectedAt ? { connectedAt: diskEntry.connectedAt } : {}),
          ...(diskEntry.discoveryError ? { discoveryError: diskEntry.discoveryError } : {}),
          ...(custom.argsTemplate ? { argsTemplate: custom.argsTemplate } : {}),
          ...(custom.description ? { description: custom.description } : {}),
        },
      };
    }

    return {
      binPath,
      info: {
        id: custom.id,
        label: custom.label || custom.id,
        bin: binPath,
        installed: true,
        auth: 'unknown',
        probeState: 'unchecked',
        models: rawModels,
        modelItems,
        supportsMcp: custom.supportsMcp ?? false,
        isCustom: true,
        ...(custom.argsTemplate ? { argsTemplate: custom.argsTemplate } : {}),
        ...(custom.description ? { description: custom.description } : {}),
      },
    };
  }

  const checkedAt = new Date().toISOString();
  const verRes = await safeExec(binPath, ['--version'], probeOptions?.timeoutMs ?? 3_000, probeOptions?.signal);
  const version = parseVersion(verRes.text);
  let probeState: LocalAgentProbeState = 'ready';
  let discoveryError: string | undefined;
  if (verRes.aborted || probeOptions?.signal?.aborted) {
    probeState = 'failed';
    discoveryError = 'Agent check was cancelled. Retry manually when ready.';
  } else if (verRes.timedOut) {
    probeState = 'failed';
    discoveryError = 'Agent check timed out. Retry manually when ready.';
  } else if (!verRes.ok && !version) {
    probeState = 'failed';
    discoveryError = 'Could not inspect this custom Agent. Verify the binary and retry manually.';
  }
  const connectedAt = probeState === 'ready' ? checkedAt : undefined;
  await writeDiskCacheEntry(custom.id, {
    bin: binPath,
    version,
    auth: probeState === 'ready' ? 'ready' : 'unknown',
    probeState,
    ...(discoveryError ? { discoveryError } : {}),
    modelItems,
    checkedAt,
    ...(connectedAt ? { connectedAt } : {}),
  });

  return {
    binPath,
    info: {
      id: custom.id,
      label: custom.label || custom.id,
      bin: binPath,
      installed,
      ...(version ? { version } : {}),
      auth: probeState === 'ready' ? 'ready' : 'unknown',
      probeState,
      models: rawModels,
      modelItems,
      supportsMcp: custom.supportsMcp ?? false,
      isCustom: true,
      checkedAt,
      ...(connectedAt ? { connectedAt } : {}),
      ...(discoveryError ? { discoveryError } : {}),
      ...(custom.argsTemplate ? { argsTemplate: custom.argsTemplate } : {}),
      ...(custom.description ? { description: custom.description } : {}),
    },
  };
}

function mergeCustomUserModels(info: LocalAgentInfo, customModelsByAgent: Record<string, string[]>): LocalAgentInfo {
  const custom = customModelsByAgent[info.id];
  const legacy = info.id === 'dsh' ? customModelsByAgent['deepseek-harness'] : undefined;
  const extraModels = [...(Array.isArray(custom) ? custom : []), ...(Array.isArray(legacy) ? legacy : [])];
  if (!extraModels.length) return info;
  const mergedIds = [...new Set([...info.models, ...extraModels])];
  const extraItems = normalizeAgentModels(extraModels, 'custom');
  const mergedItems = mergeModels(info.modelItems ?? [], extraItems);
  return { ...info, models: mergedIds, modelItems: mergedItems };
}

async function buildAgentSnapshot(only?: string): Promise<LocalAgentInfo[]> {
  const [customDefs, userSettings, diskCache] = await Promise.all([
    readCustomAgentsFromConfig(),
    getProviderService().getUserSettings().catch(() => ({})),
    readDiskCache(),
  ]);
  const builtins = only ? BUILTIN_LOCAL_AGENTS.filter(def => def.id === only) : BUILTIN_LOCAL_AGENTS;
  const [builtinResults, customResults] = await Promise.all([
    Promise.all(builtins.map((def) => trackDiscovery(probeBuiltinAgent(def, false, diskCache[def.id])))),
    Promise.all(
      customDefs
        .filter((c) => c && c.id && c.bin && (!only || c.id === only))
        .map((custom) => trackDiscovery(probeCustomAgent(custom, false, diskCache[custom.id]))),
    ),
  ]);

  const customModelsByAgent =
    userSettings && typeof userSettings === 'object' && 'customAgentModels' in userSettings && userSettings.customAgentModels
      ? userSettings.customAgentModels
      : {};

  const binMap = new Map<string, string>();
  const agents: LocalAgentInfo[] = [];
  for (const item of [...builtinResults, ...customResults]) {
    agents.push(mergeCustomUserModels(item.info, customModelsByAgent));
    if (item.binPath) {
      binMap.set(item.info.id, item.binPath);
    }
  }

  agents.sort((a, b) => Number(b.installed) - Number(a.installed));
  if (!only) cachedAgents = { fetchedAt: Date.now(), agents, binMap };
  return agents;
}

export async function discoverLocalAgents(options: { refresh?: boolean; only?: string } = {}): Promise<LocalAgentInfo[]> {
  if (options.only) return buildAgentSnapshot(options.only);
  if (options.refresh === true) {
    if (!inFlightRefresh) {
      const refreshRun = buildAgentSnapshot().finally(() => {
        if (inFlightRefresh === refreshRun) {
          inFlightRefresh = null;
        }
      });
      inFlightRefresh = trackDiscovery(refreshRun);
    }
    return inFlightRefresh;
  }

  if (cachedAgents && Date.now() - cachedAgents.fetchedAt < MEMORY_CACHE_TTL_MS) {
    return cachedAgents.agents;
  }

  if (!inFlightFast) {
    const fastRun = buildAgentSnapshot().finally(() => {
      if (inFlightFast === fastRun) {
        inFlightFast = null;
      }
    });
    inFlightFast = trackDiscovery(fastRun);
  }

  return inFlightFast;
}

export async function inspectLocalAgent(
  agentId: string,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<LocalAgentInfo> {
  const resolvedId = resolveAgentIdAlias(agentId);
  let entry = pendingInspect.get(resolvedId);

  if (!entry) {
    const controller = new AbortController();
    const run = (async () => {
      const [userSettings, customDefs] = await Promise.all([
        getProviderService().getUserSettings().catch(() => ({})),
        readCustomAgentsFromConfig(),
      ]);
      const customModelsByAgent =
        userSettings && typeof userSettings === 'object' && 'customAgentModels' in userSettings && userSettings.customAgentModels
          ? userSettings.customAgentModels
          : {};

      const builtinDef = getBuiltinAgentDef(resolvedId);
      const probeOptions: ProbeExecutionOptions = {
        signal: controller.signal,
        ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      };
      let probed: { info: LocalAgentInfo; binPath: string | null };
      if (builtinDef) {
        probed = await probeBuiltinAgent(builtinDef, true, undefined, probeOptions);
      } else {
        const customDef = customDefs.find((c) => c.id === resolvedId);
        if (!customDef) throw new Error(`Unknown local agent: ${agentId}`);
        probed = await probeCustomAgent(customDef, true, undefined, probeOptions);
      }

      const mergedInfo = mergeCustomUserModels(probed.info, customModelsByAgent);
      if (cachedAgents) {
        const updated = cachedAgents.agents.some((a) => a.id === mergedInfo.id)
          ? cachedAgents.agents.map((a) => (a.id === mergedInfo.id ? mergedInfo : a))
          : [...cachedAgents.agents, mergedInfo];
        updated.sort((a, b) => Number(b.installed) - Number(a.installed));
        cachedAgents.agents = updated;
        if (probed.binPath) cachedAgents.binMap.set(mergedInfo.id, probed.binPath);
        else cachedAgents.binMap.delete(mergedInfo.id);
      }
      return mergedInfo;
    })().finally(() => {
      pendingInspect.delete(resolvedId);
    });

    entry = { promise: trackDiscovery(run), controller, waiters: 0 };
    pendingInspect.set(resolvedId, entry);
  }

  const activeEntry = entry;
  activeEntry.waiters += 1;
  let detached = false;
  const detach = (fromAbort: boolean) => {
    if (detached) return;
    detached = true;
    activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
    if (fromAbort && activeEntry.waiters === 0 && !activeEntry.controller.signal.aborted) {
      activeEntry.controller.abort();
    }
  };

  const callerSignal = options?.signal;
  const onAbort = () => detach(true);
  if (callerSignal) {
    if (callerSignal.aborted) {
      onAbort();
    } else {
      callerSignal.addEventListener('abort', onAbort, { once: true });
    }
  }

  return activeEntry.promise.finally(() => {
    callerSignal?.removeEventListener('abort', onAbort);
    detach(false);
  });
}

export async function resolveDiscoveredAgentBinary(agentId: string, autoDetect = () => true): Promise<string | null> {
  const resolvedId = resolveAgentIdAlias(agentId);
  const cachedHit = cachedAgents?.binMap.get(resolvedId);
  const fresh = cachedAgents && Date.now() - cachedAgents.fetchedAt < MEMORY_CACHE_TTL_MS;
  if (cachedHit && fresh) return cachedHit;
  // Fast-path builtin CLI resolution (~1ms) instead of blocking the turn on a full 29-CLI scan.
  const builtinDef = getBuiltinAgentDef(resolvedId);
  const direct = builtinDef && await resolveCliBinary(builtinDef.bin, builtinDef.binAliases).catch(() => null);
  if (direct) {
    cachedAgents?.binMap.set(resolvedId, direct);
    return direct;
  }
  if (!autoDetect()) {
    const custom = (await readCustomAgentsFromConfig()).find(agent => agent.id === resolvedId);
    return custom ? resolveCliBinary(custom.bin) : null;
  }
  if (!fresh) await discoverLocalAgents({ refresh: false });
  return cachedAgents?.binMap.get(resolvedId) ?? null;
}

export async function saveCustomAgent(agent: CustomAgentConfig, autoDetect = () => true): Promise<LocalAgentInfo[]> {
  await getProviderService().saveCustomAgent(agent);
  clearAgentDiscoveryCache();
  return autoDetect() ? discoverLocalAgents({ refresh: true }) : [];
}

export async function deleteCustomAgent(id: string): Promise<boolean> {
  const removed = await getProviderService().deleteCustomAgent(id);
  clearAgentDiscoveryCache();
  return removed;
}
