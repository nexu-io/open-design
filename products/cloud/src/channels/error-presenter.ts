/**
 * Bridges `shared/channel-error-catalog` into backend channel outbound replies
 * and connection-test responses so users receive localized rich cards/embeds
 * instead of raw backend debug strings or stack traces.
 */

import type { ChannelPlatform, ChannelTestResult } from '../../shared/channels.ts';
import {
  classifyChannelError,
  getSeedChannelErrorCatalog,
  renderDiscordErrorEmbed,
  renderFeishuErrorCard,
  renderSlackErrorBlocks,
  resolveChannelErrorEntry,
  type ChannelErrorCatalogDocument,
  type ChannelErrorCode,
  type ChannelErrorSeverity,
  type ResolvedChannelError,
} from '../../shared/channel-error-catalog/index.ts';
import { channelMessages, formatChannelTemplate } from './i18n.ts';
import type { ChannelStorePort, OutboundChannelMessage, OutboundLinkItem } from './types.ts';

export type BuildChannelErrorOutboundInput = {
  chatType?: 'group' | 'dm';
  platform: ChannelPlatform;
  chatId: string;
  threadId?: string;
  replyToMessageId?: string;
  isZh?: boolean;
  locale?: string;
  publicOrigin?: string;
  workspaceName?: string | null;
  code?: string | null;
  httpStatus?: number | null;
  rawMessage?: string | null;
  error?: unknown;
  contextMeta?: Record<string, unknown>;
  catalog?: ChannelErrorCatalogDocument;
};

const WORKSPACE_SCOPED_ERROR_CODES: ReadonlySet<ChannelErrorCode> = new Set([
  'BILLING_INSUFFICIENT_CREDITS',
  'BILLING_DAILY_LIMIT_EXCEEDED',
  'BILLING_WORKSPACE_FORBIDDEN',
  'WORKSPACE_WRITE_FORBIDDEN',
  'DEPLOY_OWNER_ONLY',
]);

type ExtractedErrorMeta = { code?: string; httpStatus?: number; rawMessage?: string; chatId?: string };

const firstString = (...values: unknown[]) =>
  values.find((v): v is string => typeof v === 'string' && v.trim().length > 0);
const firstFiniteNumber = (...values: unknown[]) =>
  values.find((v): v is number => typeof v === 'number' && Number.isFinite(v));

function extractErrorMeta(error: unknown): ExtractedErrorMeta {
  if (!error || typeof error !== 'object') {
    return typeof error === 'string' && error.trim() ? { rawMessage: error.trim() } : {};
  }
  const rec = error as Record<string, unknown>;
  const details = rec.details && typeof rec.details === 'object' && !Array.isArray(rec.details)
    ? (rec.details as Record<string, unknown>)
    : undefined;
  const httpStatus = firstFiniteNumber(details?.httpStatus, rec.httpStatus, rec.status);
  const rawCode = firstString(details?.errorCode, rec.errorCode, details?.billingCode, rec.code);
  const code = httpStatus === 401 && rawCode?.toUpperCase() === 'QUOTA_EXCEEDED'
    ? 'BILLING_SERVICE_UNAUTHENTICATED'
    : rawCode;
  const rawMessage = typeof rec.message === 'string' && rec.message.trim() ? rec.message.trim() : undefined;
  const chatId = firstString(details?.chatId, rec.chatId);
  return {
    ...(code ? { code } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(rawMessage ? { rawMessage } : {}),
    ...(chatId ? { chatId } : {}),
  };
}

function severityToCardTone(severity: ChannelErrorSeverity): OutboundChannelMessage['cardTone'] {
  if (severity === 'warning') return 'approval';
  return severity === 'info' ? 'info' : 'error';
}

function buildLinks(resolved: ResolvedChannelError, originBase: string, isZh: boolean): OutboundLinkItem[] {
  const copy = channelMessages(isZh);
  const links: OutboundLinkItem[] = [];
  const seen = new Set<string>();
  const addLink = (label: string, url: string | undefined) => {
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    links.push({ label, url });
  };
  for (const action of resolved.actions) addLink(action.label, action.url);
  if (
    originBase
    && (resolved.code === 'BILLING_DAILY_LIMIT_EXCEEDED' || resolved.code === 'BILLING_INSUFFICIENT_CREDITS')
  ) {
    addLink(copy.linkOpenStudio, `${originBase}/studio`);
  }
  return links.slice(0, 4);
}

function renderPlatformText(
  platform: ChannelPlatform,
  resolved: ResolvedChannelError,
): { title: string; text: string; footer: string } {
  const footer = `Code: ${resolved.code}`;
  if (platform === 'feishu') {
    const card = renderFeishuErrorCard(resolved);
    const md = card.body.elements.find((el) => el.tag === 'markdown');
    return {
      title: card.header.title.content,
      text: md && md.tag === 'markdown' ? md.content : resolved.summary,
      footer,
    };
  }
  if (platform === 'slack') {
    const slack = renderSlackErrorBlocks(resolved);
    const header = slack.blocks.find((block) => block.type === 'header');
    const section = slack.blocks.find((block) => block.type === 'section');
    const context = slack.blocks.find((block) => block.type === 'context');
    const hintText = context && context.type === 'context'
      ? context.elements.map((el) => el.text).find((txt) => txt && !txt.startsWith('`Code:'))
      : undefined;
    const baseText = section && section.type === 'section' ? section.text.text : resolved.summary;
    return {
      title: header && header.type === 'header' ? header.text.text : resolved.title,
      text: hintText ? `${baseText}\n\n_${hintText}_` : baseText,
      footer,
    };
  }
  const embed = renderDiscordErrorEmbed(resolved);
  const hintField = embed.fields.find((field) => field.name === 'Hint');
  return {
    title: embed.title,
    text: hintField ? `${embed.description}\n\n> ${hintField.value}` : embed.description,
    footer: embed.footer.text,
  };
}

export function buildChannelErrorOutbound(input: BuildChannelErrorOutboundInput): OutboundChannelMessage {
  const extracted = extractErrorMeta(input.error);
  const incomingCode = (input.code ?? extracted.code ?? '').trim().toUpperCase();
  const isChatBusy = incomingCode === 'CHAT_BUSY';
  const isTurnPollTimeout = incomingCode === 'TURN_POLL_TIMEOUT';
  const normalizedCode = isChatBusy
    ? 'CONCURRENCY_LIMITED'
    : isTurnPollTimeout
      ? 'TURN_TIMEOUT'
      : (input.code ?? extracted.code);

  const classified = classifyChannelError({
    code: normalizedCode,
    httpStatus: input.httpStatus ?? extracted.httpStatus,
    platform: input.platform,
    rawMessage: input.rawMessage ?? extracted.rawMessage,
    error: input.error,
  });

  const locale = input.locale ?? (input.isZh ? 'zh-CN' : 'en-US');
  const isZh = locale.toLowerCase().startsWith('zh');
  const copy = channelMessages(isZh);
  const originBase = (input.publicOrigin ?? '').trim().replace(/\/+$/, '');
  const safeOrigin = /^https?:\/\/[^/\s]+/i.test(originBase) ? originBase : '';
  const taskChatId = extracted.chatId;

  // Do not pass rawMessage into template interpolation so backend debug text never leaks to end users.
  const resolved = resolveChannelErrorEntry(input.catalog ?? getSeedChannelErrorCatalog(), classified.code, {
    locale,
    platform: input.platform,
    vars: {
      publicOrigin: safeOrigin,
      channelsUrl: safeOrigin ? `${safeOrigin}/settings/channels` : '',
      odiUrl: safeOrigin ? `${safeOrigin}/studio` : '',
      billingUrl: safeOrigin ? `${safeOrigin}/settings/subscription` : '',
    },
  });

  if (input.platform === 'feishu' && (input.chatType === 'group' || input.contextMeta?.feishuAuthor)
    && (resolved.code === 'BILLING_INSUFFICIENT_CREDITS' || resolved.code === 'BILLING_DAILY_LIMIT_EXCEEDED')) {
    const daily = resolved.code === 'BILLING_DAILY_LIMIT_EXCEEDED';
    return {
      chatId: input.chatId, threadId: input.threadId, replyToMessageId: input.replyToMessageId,
      title: isZh ? '这次创作未完成' : 'Creation could not finish',
      text: isZh
        ? (daily ? '今天的额度已用完，请明天再试或联系 Odi 拥有者。' : '可用积分不足，请联系 Odi 拥有者。')
        : (daily ? 'Daily limit reached. Try tomorrow or contact the Odi owner.' : 'Insufficient credits. Contact the Odi owner.'),
      cardTone: 'info', forceCard: true,
      contextMeta: { ...input.contextMeta, errorCode: resolved.code, billingAlert: true },
    };
  }

  if (input.platform === 'feishu' && resolved.code === 'CONCURRENCY_LIMITED') {
    return {
      chatId: input.chatId, threadId: input.threadId, replyToMessageId: input.replyToMessageId,
      title: isZh ? '我现在有点忙' : 'I’m busy right now',
      text: isZh ? '我正在处理其他任务，这次还没开始。请稍后再发一次。'
        : 'I’m working on other tasks. This request hasn’t started. Please send it again later.',
      cardTone: 'info', forceCard: true,
      contextMeta: { ...input.contextMeta, errorCode: resolved.code, ...(isChatBusy ? { detailErrorCode: 'CHAT_BUSY' } : {}) },
    };
  }

  const rendered = renderPlatformText(input.platform, resolved);
  const baseLinks = buildLinks(resolved, safeOrigin, isZh);
  const links: OutboundLinkItem[] = [];
  if ((isChatBusy || isTurnPollTimeout) && taskChatId && safeOrigin) {
    const taskUrl = `${safeOrigin}/agent/${encodeURIComponent(taskChatId)}`;
    links.push({ label: copy.linkViewTask, url: taskUrl });
    for (const item of baseLinks) {
      if (item.url !== taskUrl && links.length < 4) links.push(item);
    }
  } else {
    links.push(...baseLinks);
  }

  const footer = isChatBusy
    ? 'Code: CHAT_BUSY'
    : isTurnPollTimeout
      ? 'Code: TURN_POLL_TIMEOUT'
      : rendered.footer;

  const workspaceName = input.workspaceName?.trim() || '';
  const workspaceSubtitle = workspaceName
    ? formatChannelTemplate(copy.inviteWorkspaceLine, { workspaceName })
    : undefined;
  const textWithWorkspace = workspaceName && WORKSPACE_SCOPED_ERROR_CODES.has(resolved.code)
    ? `${formatChannelTemplate(copy.workspaceMarkdownLine, { workspaceName })}\n\n${rendered.text}`
    : rendered.text;
  return {
    chatId: input.chatId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
    title: rendered.title,
    ...(workspaceSubtitle ? { subtitle: workspaceSubtitle } : {}),
    statusLabel: resolved.severity === 'info' ? copy.statusInfo : copy.statusAttention,
    text: textWithWorkspace,
    footer,
    cardTone: severityToCardTone(resolved.severity),
    forceCard: true,
    ...(links.length > 0 ? { links } : {}),
    contextMeta: {
      ...input.contextMeta,
      errorCode: resolved.code satisfies ChannelErrorCode,
      ...(isChatBusy ? { detailErrorCode: 'CHAT_BUSY' } : {}),
      ...(isTurnPollTimeout ? { detailErrorCode: 'TURN_POLL_TIMEOUT' } : {}),
      ...(taskChatId ? { chatId: taskChatId } : {}),
      ...(workspaceName ? { workspaceName } : {}),
    },
  };
}

export async function resolveChannelWorkspaceName(
  store: Pick<ChannelStorePort, 'getByIdPublic'> | undefined,
  channelId: string,
): Promise<string | null> {
  if (typeof store?.getByIdPublic !== 'function') return null;
  try {
    const ch = await store.getByIdPublic(channelId);
    return ch?.workspaceName?.trim() || null;
  } catch {
    // fail-open: workspace name enrichment on error cards is best-effort.
    return null;
  }
}

export function toChannelErrorSimulateReply(outbound: OutboundChannelMessage): {
  title?: string;
  text: string;
  links?: OutboundLinkItem[];
} {
  return {
    ...(outbound.title ? { title: outbound.title } : {}),
    text: outbound.text,
    ...(outbound.links && outbound.links.length > 0 ? { links: outbound.links } : {}),
  };
}

export function enrichChannelTestFailure(
  platform: ChannelPlatform,
  result: ChannelTestResult,
): ChannelTestResult {
  if (result.ok || result.errorCode) return result;
  const classified = classifyChannelError({ platform, rawMessage: result.error ?? result.message });
  return { ...result, errorCode: classified.code };
}
