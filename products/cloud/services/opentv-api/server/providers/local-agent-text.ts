import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentMessagePhase } from '../../../../packages/opentv-shared/agent-types.ts';
import {
  buildLocalCodingAgentModelId,
  isLocalCodingAgentIdSupportedForNodeText,
  LOCAL_CODING_AGENT_PROVIDER_ID,
} from '../../../../packages/opentv-shared/local-agent-models.ts';
import {
  AcpBootstrapError,
  runAcpAdapter,
  runAgyStreamJsonAdapter,
  runClaudeStreamAdapter,
  runCodexTurnAdapter,
  runDshHeadlessAdapter,
  runHermesOneShotAdapter,
  runPiRpcAdapter,
  type ProviderAdapterCallbacks,
} from '../agents/adapters.ts';
import {
  getBuiltinAgentDef,
  resolveAgentIdAlias,
  resolveDiscoveredAgentBinary,
} from '../agents/discovery.ts';
import type { ChatMessage } from './atlascloud.ts';
import type { TextGenerationResult } from './store.ts';

export interface LocalAgentTextRequest {
  agentId: string;
  messages: ChatMessage[];
  responseFormat?: { type: 'json_object' | 'text' };
  onDelta?: (delta: string) => void | Promise<void>;
  onReasoningDelta?: (delta: string) => void | Promise<void>;
  signal?: AbortSignal;
}

export type LocalAgentTextRunner = (
  req: LocalAgentTextRequest,
) => Promise<TextGenerationResult>;

let customRunnerForTests: LocalAgentTextRunner | null = null;
let customBinaryResolverForTests: ((agentId: string) => Promise<string | null> | string | null) | null = null;

export function setLocalAgentTextRunnerForTests(
  runner: LocalAgentTextRunner | null,
): void {
  customRunnerForTests = runner;
}

export function setLocalAgentBinaryResolverForTests(
  resolver: ((agentId: string) => Promise<string | null> | string | null) | null,
): void {
  customBinaryResolverForTests = resolver;
}

function flattenMessageContent(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  const parts: unknown = content;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part && typeof (part as { text?: unknown }).text === 'string') {
        return (part as { text: string }).text;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

export function buildLocalAgentTextPrompt(
  messages: readonly ChatMessage[],
  responseFormat?: { type: 'json_object' | 'text' },
): { instructions: string; prompt: string } {
  const systemParts: string[] = [];
  const conversationParts: string[] = [];

  for (const msg of messages) {
    const text = flattenMessageContent(msg.content).trim();
    if (!text) continue;
    if (msg.role === 'system') {
      systemParts.push(text);
    } else if (msg.role === 'user') {
      conversationParts.push(text);
    } else if (msg.role === 'assistant') {
      conversationParts.push(`[Previous assistant response]\n${text}`);
    }
  }

  systemParts.push(
    `You are executing a single read-only text generation node inside ${BRAND.displayName}. Do not inspect files, do not run shell commands, and do not modify the workspace. Reply directly with the requested output only.`,
  );

  if (responseFormat?.type === 'json_object') {
    systemParts.push(
      'Return ONLY a single valid JSON object with no markdown prose before or after it.',
    );
  }

  return {
    instructions: systemParts.join('\n\n'),
    prompt: conversationParts.join('\n\n'),
  };
}

export async function generateLocalAgentText(
  req: LocalAgentTextRequest,
): Promise<TextGenerationResult> {
  if (customRunnerForTests) {
    return customRunnerForTests(req);
  }

  const canonicalAgentId = resolveAgentIdAlias(req.agentId);
  const agentDef = getBuiltinAgentDef(canonicalAgentId);
  if (!agentDef || !isLocalCodingAgentIdSupportedForNodeText(canonicalAgentId)) {
    throw new Error(
      `本地 Coding Agent "${req.agentId}" 不支持只读文本节点运行，请切换为 Codex、Claude Code、Antigravity 等受支持的本地 Agent 或云端模型。`,
    );
  }
  // Text nodes name a single supported CLI. Its aliases are resolved directly,
  // so a missing executable never needs to trigger automatic discovery.
  const bin = customBinaryResolverForTests
    ? await customBinaryResolverForTests(canonicalAgentId)
    : await resolveDiscoveredAgentBinary(canonicalAgentId, () => false);
  if (!bin) {
    throw new Error(
      `未检测到本地 Coding Agent "${req.agentId}"，请确认已安装并在 PATH 中，或切换为其他可用模型。`,
    );
  }

  const { instructions, prompt } = buildLocalAgentTextPrompt(
    req.messages,
    req.responseFormat,
  );
  if (!prompt.trim()) {
    throw new Error('Local Coding Agent text request is missing a prompt.');
  }

  const controller = new AbortController();
  const externalSignal = req.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const messageBuffers = new Map<string, { text: string; phase?: AgentMessagePhase }>();
  const completedMessages: Array<{ id: string; text: string; phase?: AgentMessagePhase }> = [];

  const callbacks: ProviderAdapterCallbacks = {
    onThreadId: () => {},
    onStatus: () => {},
    onReasoningDelta: (_id, delta) => {
      if (delta) void req.onReasoningDelta?.(delta);
    },
    onReasoningComplete: () => {},
    onMessageDelta: (id, delta, phase) => {
      if (!delta) return;
      const existing = messageBuffers.get(id) ?? { text: '', phase };
      existing.text += delta;
      if (phase) existing.phase = phase;
      messageBuffers.set(id, existing);
      if (phase !== 'commentary') {
        void req.onDelta?.(delta);
      }
    },
    onMessageComplete: (id, text, phase) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      completedMessages.push({ id, text: cleaned, phase });
    },
    onToolStarted: () => {},
    onToolUpdated: () => {},
    onToolFinished: () => {},
    onPlanUpdate: () => {},
    onUsageUpdate: () => {},
    onApprovalRequest: async () => false,
  };

  // Run inside an isolated empty temp directory with enforceable read-only / plan
  // flags and denied permission callbacks on every supported adapter path.
  const sandboxDir = await mkdtemp(path.join(tmpdir(), 'opentv-node-agent-'));
  try {
    if (canonicalAgentId === 'codex') {
      await runCodexTurnAdapter({
        bin,
        cwd: sandboxDir,
        prompt,
        instructions,
        mode: 'plan',
        permissionMode: 'on-request',
        signal: controller.signal,
        callbacks,
      });
    } else if (canonicalAgentId === 'claude' || canonicalAgentId === 'openclaude') {
      await runClaudeStreamAdapter({
        bin,
        cwd: sandboxDir,
        prompt,
        instructions,
        mode: 'plan',
        permissionMode: 'on-request',
        signal: controller.signal,
        callbacks,
      });
    } else if (canonicalAgentId === 'pi') {
      await runPiRpcAdapter({
        bin,
        cwd: sandboxDir,
        prompt,
        instructions,
        mode: 'plan',
        signal: controller.signal,
        callbacks,
      });
    } else if (canonicalAgentId === 'dsh') {
      await runDshHeadlessAdapter({
        bin,
        cwd: sandboxDir,
        prompt,
        instructions,
        mode: 'plan',
        signal: controller.signal,
        callbacks,
      });
    } else if (canonicalAgentId === 'hermes') {
      await runHermesOneShotAdapter({
        bin,
        cwd: sandboxDir,
        prompt,
        instructions,
        mode: 'plan',
        signal: controller.signal,
        callbacks,
      });
    } else if (agentDef.acpArgs || agentDef.acpBin) {
      try {
        await runAcpAdapter({
          agentDef,
          bin,
          cwd: sandboxDir,
          prompt,
          instructions,
          mode: 'plan',
          permissionMode: 'on-request',
          mcpServers: [],
          signal: controller.signal,
          callbacks,
        });
      } catch (err) {
        if (err instanceof AcpBootstrapError && canonicalAgentId === 'agy') {
          await runAgyStreamJsonAdapter({
            bin,
            cwd: sandboxDir,
            prompt,
            instructions,
            mode: 'plan',
            permissionMode: 'on-request',
            signal: controller.signal,
            callbacks,
          });
        } else {
          throw err;
        }
      }
    } else if (canonicalAgentId === 'agy') {
      await runAgyStreamJsonAdapter({
        bin,
        cwd: sandboxDir,
        prompt,
        instructions,
        mode: 'plan',
        permissionMode: 'on-request',
        signal: controller.signal,
        callbacks,
      });
    } else {
      throw new Error(
        `本地 Coding Agent "${req.agentId}" 缺少只读文本适配层，已拒绝执行。`,
      );
    }
  } finally {
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    await rm(sandboxDir, { recursive: true, force: true }).catch(() => {});
  }

  const finalNonCommentary = [...completedMessages]
    .reverse()
    .find((m) => m.phase !== 'commentary' && m.text.trim().length > 0);
  const latestCompleted = [...completedMessages]
    .reverse()
    .find((m) => m.text.trim().length > 0);
  const bufferedText = [...messageBuffers.values()]
    .filter((entry) => entry.phase !== 'commentary' && entry.text.trim().length > 0)
    .map((entry) => entry.text.trim())
    .join('\n\n');
  const fallbackBuffered = [...messageBuffers.values()]
    .map((entry) => entry.text.trim())
    .filter(Boolean)
    .join('\n\n');

  const content = (
    finalNonCommentary?.text ||
    latestCompleted?.text ||
    bufferedText ||
    fallbackBuffered
  ).trim();

  if (!content) {
    throw new Error(
      `本地 Coding Agent "${req.agentId}" 未返回有效文本输出，请检查该 Agent 登录状态后重试。`,
    );
  }

  return {
    content,
    toolCalls: [],
    modelId: buildLocalCodingAgentModelId(canonicalAgentId),
    providerId: LOCAL_CODING_AGENT_PROVIDER_ID,
    estimatedCostUsd: 0,
  };
}
