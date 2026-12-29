import { classifyChannelError } from '../shared/channel-error-catalog/index.ts';

type ClaudeThreadRecoveryReason = 'context_overflow' | 'stale_thread';

interface ClaudeThreadRecoveryTarget {
  resumedFromStale?: boolean;
  turnStartThreadUsage?: unknown;
  chat: {
    threadId?: string;
    threadUsage?: unknown;
  };
}

function resolveRecoveryReason(
  message: string,
  staleThreadResumeRe: RegExp,
): ClaudeThreadRecoveryReason | undefined {
  if (classifyChannelError({ rawMessage: message }).code === 'CONTEXT_OVERFLOW') {
    return 'context_overflow';
  }
  if (staleThreadResumeRe.test(message)) {
    return 'stale_thread';
  }
  return undefined;
}

function buildRecoveryPrompt(
  reason: ClaudeThreadRecoveryReason,
  digest: string,
  turnPrompt: string,
  staleHistoryTag: string,
): string {
  if (!digest) return turnPrompt;
  if (reason === 'context_overflow') {
    return `<compacted-history>\nThis conversation continues in a new Agent session because the previous session exceeded the context limit. Earlier messages:\n${digest}\n</compacted-history>\n\n${turnPrompt}`;
  }
  return `<${staleHistoryTag}>\nThis conversation continues in a new Agent session because the previous session could not be resumed. Earlier messages:\n${digest}\n</${staleHistoryTag}>\n\n${turnPrompt}`;
}

export async function recoverClaudeThread(options: {
  error: unknown;
  staleThreadResumeRe: RegExp;
  staleHistoryTag: string;
  active: ClaudeThreadRecoveryTarget;
  digest: () => string;
  persist: () => Promise<unknown>;
  turnPrompt: string;
  retry: (fallbackPrompt: string) => Promise<void>;
}): Promise<boolean> {
  const message = options.error instanceof Error ? options.error.message : String(options.error);
  const reason = resolveRecoveryReason(message, options.staleThreadResumeRe);
  if (!reason) return false;
  if (reason === 'stale_thread') {
    options.active.resumedFromStale = true;
  }
  const digest = options.digest();
  options.active.chat.threadId = undefined;
  options.active.chat.threadUsage = undefined;
  options.active.turnStartThreadUsage = undefined;
  await options.persist();
  await options.retry(buildRecoveryPrompt(reason, digest, options.turnPrompt, options.staleHistoryTag));
  return true;
}
