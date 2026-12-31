import { channelMessages } from './i18n.ts';
import { isChinesePrompt } from './interaction.ts';
import type { ChannelActorAction } from './router-helpers.ts';
import type { CloudTurnJob, CloudTurnJobPort } from './turn-job-port.ts';
import type {
  ChannelDeployPort,
  ChannelOwner,
  ChannelSuperAgentTurnResult,
  ChannelTurnInboundContext,
  ChannelUploadedAttachment,
  InboundChannelEvent,
  OutboundChannelMessage,
} from './types.ts';

export type TurnJobPayload =
  | {
      kind: 'run_turn';
      owner: ChannelOwner;
      resumeChatId?: string;
      input: {
        channelId: string;
        chatId?: string;
        title: string;
        text: string;
        hiddenInstructions?: string;
        requestId: string;
        model?: string;
        paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
        attachments?: ChannelUploadedAttachment[];
        inboundContext?: ChannelTurnInboundContext;
      };
    }
  | {
      kind: 'upload_attachment';
      owner: ChannelOwner;
      input: {
        chatId?: string;
        filename: string;
        mimeType: string;
        bytesBase64: string;
      };
    }
  | { kind: 'abort_turn'; owner: ChannelOwner; chatId: string }
  | { kind: 'get_chat'; owner: ChannelOwner; chatId: string }
  | { kind: 'answer_approval'; owner: ChannelOwner; chatId: string; approvalId: string; approved: boolean }
  | {
      kind: 'deploy_publish';
      owner: ChannelOwner;
      input: Parameters<ChannelDeployPort['publishProject']>[1];
    }
  | {
      kind: 'deploy_status';
      owner: ChannelOwner;
      input: Parameters<ChannelDeployPort['getPublicationStatus']>[1];
    }
  | {
      kind: 'deploy_stop';
      owner: ChannelOwner;
      input: Parameters<ChannelDeployPort['stopPublication']>[1];
    }
  | { kind: 'pa_list_sessions'; owner: ChannelOwner }
  | { kind: 'pa_inspect_session'; owner: ChannelOwner; chatId: string }
  | { kind: 'pa_search_sessions'; owner: ChannelOwner; query: string }
  | {
      kind: 'pa_create_and_run';
      owner: ChannelOwner;
      input: {
        title: string;
        text: string;
        hiddenInstructions?: string;
        requestId: string;
        model?: string;
        paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
        channelId?: string;
        attachments?: ChannelUploadedAttachment[];
      };
    }
  | {
      kind: 'pa_send_to_session';
      owner: ChannelOwner;
      input: {
        chatId: string;
        title?: string;
        text: string;
        hiddenInstructions?: string;
        requestId: string;
        model?: string;
        paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
        channelId?: string;
        attachments?: ChannelUploadedAttachment[];
      };
    }
  | {
      kind: 'pa_start_async';
      owner: ChannelOwner;
      resumeChatId?: string;
      input: {
        chatId?: string;
        title: string;
        text: string;
        hiddenInstructions?: string;
        requestId: string;
        model?: string;
        paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
        channelId?: string;
        attachments?: ChannelUploadedAttachment[];
        inboundContext?: ChannelTurnInboundContext;
      };
    }
  | { kind: 'pa_stop_session'; owner: ChannelOwner; chatId: string }
  | { kind: 'pa_answer_approval'; owner: ChannelOwner; chatId: string; approvalId: string; accepted: boolean }
  | { kind: 'pa_rename_session'; owner: ChannelOwner; chatId: string; title: string };

const SYNC_JOB_POLL_MS = 40;
export const SYNC_JOB_TIMEOUT_MS = 30_000;
export const DEFAULT_ASYNC_JOB_WATCH_TIMEOUT_MS = 35 * 60_000;
export const ASYNC_JOB_POLL_INTERVAL_MS = 120;

export function watchAsyncTurnJob(
  turnJobs: CloudTurnJobPort,
  jobId: string,
  fallbackChatId: string,
  onSettled: (result: ChannelSuperAgentTurnResult) => Promise<void>,
  asyncTimeoutMs: number,
  pollIntervalMs = ASYNC_JOB_POLL_INTERVAL_MS,
): void {
  const deadline = Date.now() + asyncTimeoutMs;
  let stopped = false;

  const scheduleNext = () => {
    if (stopped) return;
    const timer = setTimeout(() => {
      void tick();
    }, pollIntervalMs);
    if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') {
      (timer as unknown as { unref: () => void }).unref();
    }
  };

  const finish = async (result: ChannelSuperAgentTurnResult) => {
    if (stopped) return;
    stopped = true;
    await onSettled(result).catch(() => {
      // fail-open: settlement errors are handled upstream by Odi runtime.
    });
  };

  const tick = async () => {
    if (stopped) return;
    if (Date.now() >= deadline) {
      await finish({
        chatId: fallbackChatId,
        state: 'failed',
        assistantText: '',
        error: `Timed out waiting for async channel turn job ${jobId}`,
        artifacts: [],
        approvals: [],
      });
      return;
    }
    try {
      const current = await turnJobs.getJob?.(jobId);
      if (current?.status === 'completed' && current.result) {
        await finish(current.result as ChannelSuperAgentTurnResult);
        return;
      }
      if (current?.status === 'failed') {
        await finish({
          chatId: fallbackChatId,
          state: 'failed',
          assistantText: '',
          error: current.error || 'Channel turn job failed',
          artifacts: [],
          approvals: [],
        });
        return;
      }
      if (current?.status === 'cancelled') {
        await finish({
          chatId: fallbackChatId,
          state: 'cancelled',
          assistantText: '',
          artifacts: [],
          approvals: [],
        });
        return;
      }
      scheduleNext();
    } catch {
      // fail-open: stop detached polling if Redis/port disconnects during shutdown.
      stopped = true;
    }
  };

  scheduleNext();
}

export async function submitAndAwaitTurnJob<T>(
  turnJobs: CloudTurnJobPort,
  input: {
    idempotencyKey: string;
    workspaceId: string;
    channelId: string;
    originSenderId?: string;
    payload: TurnJobPayload;
  },
  timeoutMs = SYNC_JOB_TIMEOUT_MS,
): Promise<T> {
  const job = await turnJobs.submit(input);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = await turnJobs.getJob?.(job.id);
    if (current?.status === 'completed') {
      return current.result as T;
    }
    if (current?.status === 'failed') {
      throw new Error(current.error || 'Channel turn job failed');
    }
    if (current?.status === 'cancelled') {
      throw new Error('Channel turn job cancelled');
    }
    await new Promise((resolve) => setTimeout(resolve, SYNC_JOB_POLL_MS));
  }
  throw new Error(`Timed out waiting for channel turn job ${job.id}`);
}

export function syntheticEventForJob(
  job: CloudTurnJob,
  ctx?: ChannelTurnInboundContext,
  text = '',
): InboundChannelEvent {
  return {
    channelId: job.channelId,
    platform: ctx?.platform ?? 'feishu',
    eventId: job.id,
    chatId: ctx?.chatId ?? job.channelId,
    threadKey: ctx?.threadKey ?? ctx?.chatId ?? job.channelId,
    threadId: ctx?.threadId,
    messageId: ctx?.messageId,
    senderId: ctx?.senderId ?? 'worker',
    senderName: ctx?.senderName,
    chatType: ctx?.chatType ?? 'dm',
    isMentioned: true,
    text,
    contextMeta: ctx?.contextMeta,
  };
}

export function requiredActionForJob(payload: TurnJobPayload): ChannelActorAction {
  switch (payload.kind) {
    case 'deploy_status':
      return 'deploy_read';
    case 'deploy_publish':
    case 'deploy_stop':
      return 'deploy_write';
    case 'get_chat':
    case 'pa_list_sessions':
    case 'pa_inspect_session':
    case 'pa_search_sessions':
      return 'read';
    default:
      return 'write';
  }
}

export function ensureOdiWorkspaceLinkForOrigin(
  publicOrigin: string,
  eventText: string,
  outbound: OutboundChannelMessage,
): OutboundChannelMessage {
  const originBase = publicOrigin.replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(originBase)) return outbound;
  const existingLinks = outbound.links ?? [];
  if (existingLinks.some((l) => /\/odi(?:[/?#]|$)/i.test(l.url))) return outbound;
  const copy = channelMessages(isChinesePrompt(eventText) || isChinesePrompt(outbound.text));
  const odiLink = { label: copy.linkOpenOdi, url: `${originBase}/odi` };
  if (existingLinks.length < 4) {
    return { ...outbound, links: [...existingLinks, odiLink] };
  }
  // Preserve primary video download/playback links and `/agent/` task links when making room for Open Odi.
  const isProtected = (item: { label: string; url: string }) =>
    /\/(?:exports\/[^/]+\/(?:download|view|file)|agent\/)/i.test(item.url)
    || /下载视频|download video/i.test(item.label);
  const kept = [...existingLinks];
  let dropIdx = -1;
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    if (!isProtected(kept[i]!)) {
      dropIdx = i;
      break;
    }
  }
  if (dropIdx >= 0) {
    kept.splice(dropIdx, 1);
    return { ...outbound, links: [...kept.slice(0, 3), odiLink] };
  }
  return { ...outbound, links: [...kept.slice(0, 3), odiLink] };
}
