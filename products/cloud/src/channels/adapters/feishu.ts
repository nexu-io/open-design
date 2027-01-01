import { createHash } from 'node:crypto';
import { chunkChannelText, type ChannelBotIdentity, type ChannelTestResult } from '../../../shared/channels.ts';
import {
  decodePbbp2Frame,
  encodePbbp2Frame,
  getPbbp2Header,
  PBBP2_METHOD_CONTROL,
  PBBP2_METHOD_DATA,
} from '../codecs/feishu-pbbp2.ts';
import { OPENDESIGN_BRAND } from '../brand.ts';
import { fetchWithRetryAfter } from '../crypto.ts';
import { CHANNEL_STATIC_COPY, channelMessages } from '../i18n.ts';
import { classifyPermanentGatewayCredentialError } from '../observability.ts';
import type {
  ActiveChannelTransport,
  AdapterInboundCallbacks,
  AdapterRuntimeOptions,
  ChannelAdapter,
  ChannelReactionEmoji,
  ChannelReactionHandle,
  DecryptedChannel,
  InboundChannelEvent,
  OutboundChannelMessage,
} from '../types.ts';
import {
  buildFeishuCardPayload,
  feishuBaseUrl,
  isChineseFeishuText,
  sanitizeFeishuCardMarkdown,
  sendFeishuFiles,
  shouldUseFeishuCard,
  uploadFeishuMedia,
} from './feishu-cards.ts';

export { buildFeishuCardPayload, feishuBaseUrl, sanitizeFeishuCardMarkdown, shouldUseFeishuCard };

type CachedToken = { token: string; expiresAt: number };
const tokenCache = new Map<string, CachedToken>();

export function clearFeishuTokenCache(): void {
  tokenCache.clear();
}

export function stripFeishuMentions(text: string): string {
  return text
    .replace(/@_user_\d+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim();
}

function buildFeishuTokenCacheKey(
  base: string,
  channel: DecryptedChannel,
  appId: string,
  appSecret: string,
): string {
  const secretHash = createHash('sha256').update(appSecret).digest('hex');
  const workspaceId = channel.workspaceId ?? '';
  const ownerId = channel.ownerId ?? '';
  const channelId = channel.id ?? '';
  return `${base}:${workspaceId}:${ownerId}:${channelId}:${appId}:${secretHash}`;
}

export async function getFeishuTenantToken(
  channel: DecryptedChannel,
  fetchImpl: typeof fetch = fetch,
  options?: { bypassCache?: boolean },
): Promise<string> {
  const appId = channel.credentials.appId?.trim();
  const appSecret = channel.credentials.appSecret?.trim();
  if (!appId || !appSecret) {
    throw new Error('Feishu App ID and App Secret are required.');
  }
  const base = feishuBaseUrl(channel.config.domain);
  const bypassCache = Boolean(options?.bypassCache);
  const cacheKey = bypassCache ? '' : buildFeishuTokenCacheKey(base, channel, appId, appSecret);
  if (!bypassCache) {
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }
  }
  const res = await fetchImpl(`${base}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  });
  const data = (await res.json().catch(() => {
    /* fail-open: non-JSON Feishu token response handled via HTTP status below */
    return {};
  })) as {
    code?: number;
    msg?: string;
    tenant_access_token?: string;
    expire?: number;
  };
  if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
    const authErr = new Error(data.msg || `Feishu auth failed (${res.status})`) as Error & {
      status?: number;
      providerCode?: number;
    };
    authErr.status = res.status;
    if (typeof data.code === 'number') authErr.providerCode = data.code;
    throw authErr;
  }
  if (!bypassCache) {
    const ttlMs = Math.max(120, Number(data.expire ?? 7200)) * 1000;
    if (tokenCache.size >= 256) {
      const firstKey = tokenCache.keys().next().value;
      if (firstKey) tokenCache.delete(firstKey);
    }
    tokenCache.set(cacheKey, {
      token: data.tenant_access_token,
      expiresAt: Date.now() + ttlMs,
    });
  }
  return data.tenant_access_token;
}

const FEISHU_NON_TEXT_MESSAGE_TYPES = new Set(['image', 'file', 'audio', 'media']);
const FEISHU_POST_ATTACHMENT_TAGS = new Set(['img', 'media', 'file']);

function postContentRowsHaveAttachment(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    for (const node of row) {
      if (!node || typeof node !== 'object') continue;
      const tag = (node as { tag?: unknown }).tag;
      if (typeof tag === 'string' && FEISHU_POST_ATTACHMENT_TAGS.has(tag.toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}

export function feishuPostHasAttachment(contentRaw: string | undefined): boolean {
  if (!contentRaw) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(contentRaw);
  } catch {
    // fail-open: malformed post JSON carries no parseable attachment nodes
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const record = parsed as Record<string, unknown>;
  if (postContentRowsHaveAttachment(record.content)) return true;
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (postContentRowsHaveAttachment((value as Record<string, unknown>).content)) {
        return true;
      }
    }
  }
  return false;
}

function parseFeishuContentText(messageType: string | undefined, contentRaw: string | undefined): string {
  if (!contentRaw) return '';
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(contentRaw) as Record<string, unknown>;
  } catch {
    return contentRaw.trim();
  }
  if (messageType === 'text' && typeof parsed.text === 'string') {
    return stripFeishuMentions(parsed.text);
  }
  if (messageType === 'post') {
    const localeBody = (parsed.zh_cn ?? parsed.en_us ?? parsed) as { title?: string; content?: unknown[][] };
    const lines: string[] = [];
    if (typeof localeBody.title === 'string' && localeBody.title.trim()) {
      lines.push(localeBody.title.trim());
    }
    if (Array.isArray(localeBody.content)) {
      for (const row of localeBody.content) {
        if (!Array.isArray(row)) continue;
        const rowText = row
          .map((item) => {
            if (!item || typeof item !== 'object') return '';
            const rec = item as { tag?: string; text?: string };
            return typeof rec.text === 'string' ? rec.text : '';
          })
          .join('');
        if (rowText.trim()) lines.push(rowText.trim());
      }
    }
    return stripFeishuMentions(lines.join('\n'));
  }
  return '';
}

export function parseFeishuEventPayload(
  channel: DecryptedChannel,
  payload: Record<string, unknown>,
  botOpenId?: string,
): InboundChannelEvent | null {
  const header = payload.header as { event_id?: string; event_type?: string } | undefined;
  const event = payload.event as Record<string, unknown> | undefined;
  if (!header || !event) return null;

  if (header.event_type === 'card.action.trigger') {
    const action = event.action as { value?: Record<string, unknown> } | undefined;
    const val = action?.value ?? {};
    const operator = event.operator as { open_id?: string } | undefined;
    const context = event.context as { open_chat_id?: string; open_message_id?: string; open_thread_id?: string } | undefined;
    const chatId = String(context?.open_chat_id ?? val.chatId ?? '');
    if (!chatId) return null;
    const threadId = (typeof val.threadId === 'string' && val.threadId.trim())
      || (typeof context?.open_thread_id === 'string' && context.open_thread_id.trim())
      || undefined;
    const kind = val.kind === 'approve'
      || val.kind === 'reject'
      || val.kind === 'deploy'
      || val.kind === 'pairing_approve'
      || val.kind === 'pairing_reject'
      ? val.kind
      : undefined;
    const callbackLocale = typeof val.locale === 'string' && val.locale.trim() ? val.locale.trim() : undefined;
    return {
      channelId: channel.id,
      platform: 'feishu',
      eventId: String(header.event_id ?? `${Date.now()}`),
      chatId,
      threadKey: threadId ? `${chatId}:${threadId}` : chatId,
      ...(threadId ? { threadId } : {}),
      messageId: context?.open_message_id,
      senderId: String(operator?.open_id ?? 'unknown'),
      chatType: 'dm',
      isMentioned: true,
      text: kind === 'approve' ? '/approve' : kind === 'reject' ? '/reject' : kind === 'deploy' ? '/deploy' : '',
      ...(callbackLocale ? { contextMeta: { locale: callbackLocale } } : {}),
      ...(kind
        ? {
            interactionAction: {
              kind,
              targetId: typeof val.targetId === 'string' ? val.targetId : undefined,
              ...(typeof val.sessionId === 'string' && val.sessionId ? { sessionId: val.sessionId } : {}),
            },
          }
        : {}),
    };
  }

  if (header.event_type !== 'im.message.receive_v1') return null;

  const sender = event.sender as {
    sender_type?: string;
    sender_id?: { open_id?: string; user_id?: string; union_id?: string };
  } | undefined;
  if (sender?.sender_type === 'app') return null;

  const message = event.message as {
    message_id?: string;
    thread_id?: string;
    root_id?: string;
    parent_id?: string;
    chat_id?: string;
    chat_type?: string;
    message_type?: string;
    content?: string;
    mentions?: Array<{ key?: string; name?: string; id?: { open_id?: string } }>;
  } | undefined;
  if (!message?.chat_id || !message.message_id) return null;

  const text = parseFeishuContentText(message.message_type, message.content);
  const isNonTextAttachment = Boolean(
    (message.message_type && FEISHU_NON_TEXT_MESSAGE_TYPES.has(message.message_type))
    || (message.message_type === 'post' && feishuPostHasAttachment(message.content)),
  );
  if (!text && !isNonTextAttachment) return null;

  const chatType: 'dm' | 'group' = message.chat_type === 'p2p' ? 'dm' : 'group';
  const mentions = Array.isArray(message.mentions) ? message.mentions : [];
  const isMentioned = chatType === 'dm'
    || (botOpenId
      ? mentions.some((m) => m.id?.open_id === botOpenId)
      : mentions.length > 0);
  const threadId = message.thread_id || message.root_id || message.parent_id || undefined;
  // Isolate regular-group root messages by message_id so distinct threads never overwrite
  // one another; when a reply enters a Feishu thread (omt_*) with root_id pointing back to
  // the original root message, preserve fallbackThreadKey so the router finds the root session.
  const threadKey = chatType === 'group'
    ? `${message.chat_id}:${threadId ?? message.message_id}`
    : (threadId ? `${message.chat_id}:${threadId}` : message.chat_id);
  const fallbackRootId = chatType === 'group' && message.thread_id
    ? (message.root_id || message.parent_id)
    : undefined;
  const fallbackThreadKey = fallbackRootId && fallbackRootId !== message.thread_id
    ? `${message.chat_id}:${fallbackRootId}`
    : undefined;
  const senderId = sender?.sender_id?.open_id || sender?.sender_id?.user_id || sender?.sender_id?.union_id || 'unknown';
  const isZhChannel = channel.config.domain !== 'lark';
  const syntheticPlaceholder = isZhChannel
    ? CHANNEL_STATIC_COPY.feishuImageUnsupported
    : CHANNEL_STATIC_COPY.feishuFileUnsupported;
  const contextMeta: Record<string, unknown> = {
    ...(isNonTextAttachment
      ? { nonTextAttachment: true, ...(!text ? { syntheticAttachmentPlaceholder: true } : {}) }
      : {}),
    ...(fallbackThreadKey ? { fallbackThreadKey } : {}),
  };

  return {
    channelId: channel.id,
    platform: 'feishu',
    eventId: header.event_id || message.message_id,
    chatId: message.chat_id,
    threadKey,
    threadId,
    messageId: message.message_id,
    senderId,
    chatType,
    isMentioned,
    text: text || syntheticPlaceholder,
    ...(Object.keys(contextMeta).length > 0 ? { contextMeta } : {}),
  };
}

export const feishuAdapter: ChannelAdapter = {
  platform: 'feishu',

  async testConnection(channel: DecryptedChannel, fetchImpl: typeof fetch = fetch): Promise<ChannelTestResult> {
    try {
      const token = await getFeishuTenantToken(channel, fetchImpl, { bypassCache: true });
      const base = feishuBaseUrl(channel.config.domain);
      const res = await fetchImpl(`${base}/open-apis/bot/v3/info`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json().catch(() => {
        /* fail-open: non-JSON bot info error handled via HTTP status below */
        return {};
      })) as {
        code?: number;
        msg?: string;
        bot?: { app_name?: string; open_id?: string };
      };
      if (!res.ok || data.code !== 0) {
        const rawErr = data.msg || `Feishu bot info check failed (${res.status})`;
        const perm = classifyPermanentGatewayCredentialError(
          {
            message: typeof data.code === 'number' && data.code !== 0 ? `${rawErr} (code ${data.code})` : rawErr,
            status: res.status,
          },
          { platform: 'feishu' },
        );
        return {
          ok: false,
          error: rawErr,
          ...(perm ? { errorCode: perm.errorCode } : {}),
        };
      }
      const botIdentity: ChannelBotIdentity = {
        ...(data.bot?.open_id ? { botId: data.bot.open_id } : {}),
        ...(data.bot?.app_name ? { botName: data.bot.app_name } : {}),
      };
      return {
        ok: true,
        botIdentity,
        message: botIdentity.botName
          ? `Connected to ${botIdentity.botName}`
          : 'Feishu credentials verified.',
      };
    } catch (error) {
      const rawErr = error instanceof Error ? error.message : 'Feishu connection failed.';
      const errMeta = error && typeof error === 'object' ? (error as { status?: number; providerCode?: number }) : null;
      const perm = classifyPermanentGatewayCredentialError(
        {
          message:
            typeof errMeta?.providerCode === 'number' && errMeta.providerCode !== 0
              ? `${rawErr} (code ${errMeta.providerCode})`
              : rawErr,
          status: errMeta?.status,
        },
        { platform: 'feishu' },
      );
      return {
        ok: false,
        error: rawErr,
        ...(perm ? { errorCode: perm.errorCode } : {}),
      };
    }
  },

  async startTransport(
    channel: DecryptedChannel,
    callbacks: AdapterInboundCallbacks,
    options?: AdapterRuntimeOptions,
  ): Promise<ActiveChannelTransport> {
    const fetchImpl = options?.fetchImpl ?? fetch;
    const appId = channel.credentials.appId?.trim();
    const appSecret = channel.credentials.appSecret?.trim();
    if (!appId || !appSecret) {
      throw new Error('Feishu App ID and App Secret are required for WebSocket mode.');
    }
    const base = feishuBaseUrl(channel.config.domain);
    let stopped = false;
    let activeWs: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = 2000;
    let botOpenId = channel.botIdentity?.botId;

    const clearTimers = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = async () => {
      if (stopped || options?.signal?.aborted) return;
      try {
        await callbacks.onStatus?.('connecting', null);
        if (!botOpenId) {
          const check = await feishuAdapter.testConnection(channel, fetchImpl);
          if (check.ok && check.botIdentity?.botId) {
            botOpenId = check.botIdentity.botId;
            await callbacks.onStatus?.('connecting', null, check.botIdentity);
          } else if (!check.ok && check.errorCode) {
            const testPerm = classifyPermanentGatewayCredentialError(
              { code: check.errorCode },
              { platform: 'feishu' },
            );
            if (testPerm) {
              const permErr = new Error(check.error || testPerm.reason) as Error & { code?: string };
              permErr.code = testPerm.errorCode;
              throw permErr;
            }
          }
        }
        const endpointRes = await fetchImpl(`${base}/callback/ws/endpoint`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', locale: 'zh' },
          body: JSON.stringify({ AppID: appId, AppSecret: appSecret }),
        });
        const endpointData = (await endpointRes.json().catch(() => {
          /* fail-open: non-JSON WS endpoint response handled via HTTP status below */
          return {};
        })) as {
          code?: number;
          msg?: string;
          data?: { URL?: string; ClientConfig?: { PingInterval?: number; ReconnectInterval?: number } };
        };
        if (!endpointRes.ok || endpointData.code !== 0 || !endpointData.data?.URL) {
          const rawMsg =
            endpointData.msg
            || (endpointRes.status === 401
              ? 'Feishu WS endpoint unauthorized (401)'
              : `Feishu WS endpoint failed (${endpointRes.status})`);
          const message =
            typeof endpointData.code === 'number'
            && endpointData.code !== 0
            && !rawMsg.includes(String(endpointData.code))
              ? `${rawMsg} (code ${endpointData.code})`
              : rawMsg;
          const endpointErr = new Error(message) as Error & { status?: number };
          endpointErr.status = endpointRes.status;
          throw endpointErr;
        }
        const wsUrl = endpointData.data.URL;
        const parsedWs = new URL(wsUrl);
        const serviceId = Number.parseInt(parsedWs.searchParams.get('service_id') ?? '0', 10) || 0;
        const pingSec = Math.max(15, Number(endpointData.data.ClientConfig?.PingInterval ?? 90));

        if (stopped || options?.signal?.aborted) return;
        const ws = new WebSocket(wsUrl);
        ws.binaryType = 'arraybuffer';
        activeWs = ws;

        ws.addEventListener('open', () => {
          backoffMs = 2000;
          void callbacks.onStatus?.('connected', null);
          void getFeishuTenantToken(channel, fetchImpl).catch(() => {
            /* fail-open: token pre-warm is an optimization only */
          });
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              const ping = encodePbbp2Frame({
                seqId: 0n,
                logId: 0n,
                service: serviceId,
                method: PBBP2_METHOD_CONTROL,
                headers: [{ key: 'type', value: 'ping' }],
              });
              ws.send(ping);
            }
          }, pingSec * 1000);
          if (typeof (pingTimer as unknown as { unref?: () => void }).unref === 'function') {
            (pingTimer as unknown as { unref: () => void }).unref();
          }
        });

        ws.addEventListener('message', (evt) => {
          void (async () => {
            const bytes = evt.data instanceof ArrayBuffer
              ? new Uint8Array(evt.data)
              : evt.data instanceof Uint8Array
                ? evt.data
                : null;
            if (!bytes) return;
            const frame = decodePbbp2Frame(bytes);
            if (frame.method === PBBP2_METHOD_CONTROL) {
              return;
            }
            if (frame.method === PBBP2_METHOD_DATA) {
              const msgType = getPbbp2Header(frame, 'type');
              const ackBytes = encodePbbp2Frame({
                ...frame,
                payload: Buffer.from(JSON.stringify({ code: 200 }), 'utf8'),
              });
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(ackBytes);
              }
              if ((msgType === 'event' || msgType === 'card') && frame.payload) {
                try {
                  const json = JSON.parse(Buffer.from(frame.payload).toString('utf8')) as Record<string, unknown>;
                  const inbound = parseFeishuEventPayload(channel, json, botOpenId);
                  if (inbound) {
                    void callbacks.onInbound(inbound).catch(() => {
                      /* fail-open: inbound router logs and handles errors */
                    });
                  }
                } catch {
                  // fail-open: ignore malformed Feishu event payloads
                }
              }
            }
          })();
        });

        ws.addEventListener('close', () => {
          clearTimers();
          if (stopped || options?.signal?.aborted) return;
          void callbacks.onStatus?.('connecting', 'Connection closed; reconnecting...');
          reconnectTimer = setTimeout(() => {
            void connect();
          }, backoffMs);
          backoffMs = Math.min(60_000, backoffMs * 2);
        });

        ws.addEventListener('error', () => {
          void callbacks.onStatus?.('error', 'Feishu WebSocket error');
        });
      } catch (error) {
        clearTimers();
        if (stopped || options?.signal?.aborted) return;
        const msg = error instanceof Error ? error.message : 'Feishu WebSocket connection failed';
        const httpStatus =
          error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
            ? (error as { status: number }).status
            : undefined;
        const permanentCredErr = classifyPermanentGatewayCredentialError(error, {
          platform: 'feishu',
          httpStatus,
        });
        if (permanentCredErr) {
          stopped = true;
          await callbacks.onStatus?.('error', msg, undefined, {
            ...(httpStatus !== undefined ? { httpStatus } : {}),
            permanentCredentialError: permanentCredErr,
          });
          return;
        }
        await callbacks.onStatus?.('error', msg, undefined, {
          ...(httpStatus !== undefined ? { httpStatus } : {}),
          permanentCredentialError: null,
        });
        reconnectTimer = setTimeout(() => {
          void connect();
        }, backoffMs);
        backoffMs = Math.min(60_000, backoffMs * 2);
      }
    };

    const onAbort = () => {
      stopped = true;
      clearTimers();
      try { activeWs?.close(); } catch { /* fail-open: socket may already be closed */ }
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });
    await connect();

    return {
      async stop() {
        stopped = true;
        options?.signal?.removeEventListener('abort', onAbort);
        clearTimers();
        try { activeWs?.close(); } catch { /* fail-open: socket may already be closed */ }
        activeWs = null;
      },
    };
  },

  async sendMessage(
    channel: DecryptedChannel,
    message: OutboundChannelMessage,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ messageId?: string }> {
    const token = await getFeishuTenantToken(channel, fetchImpl);
    const base = feishuBaseUrl(channel.config.domain);
    const useReply = Boolean(message.replyToMessageId);
    const replyInThread = useReply && Boolean(message.threadId?.startsWith('omt_'));
    const receiveIdType = message.contextMeta?.receiveIdType === 'open_id' ? 'open_id' : 'chat_id';
    const endpoint = useReply
      ? `${base}/open-apis/im/v1/messages/${encodeURIComponent(message.replyToMessageId!)}/reply`
      : `${base}/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`;

    const { uploadedImages, uploadedFiles } = await uploadFeishuMedia(channel, token, message, fetchImpl);
    let lastMessageId: string | undefined;

    const useCard = shouldUseFeishuCard(message, uploadedImages.length);
    if (useCard) {
      const card = buildFeishuCardPayload(message, uploadedImages);
      const body = useReply
        ? { msg_type: 'interactive', content: JSON.stringify(card), ...(replyInThread ? { reply_in_thread: true } : {}) }
        : { receive_id: message.chatId, msg_type: 'interactive', content: JSON.stringify(card) };
      const res = await fetchWithRetryAfter(fetchImpl, endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => {
        /* fail-open: non-JSON Feishu card response falls back to status/text delivery */
        return {};
      })) as { code?: number; msg?: string; data?: { message_id?: string } };
      if (res.ok && data.code === 0) {
        await sendFeishuFiles(endpoint, useReply, message.chatId, token, uploadedFiles, fetchImpl, replyInThread, channel);
        return { messageId: data.data?.message_id };
      }
      if (res.status === 429) {
        throw new Error(data.msg || 'Feishu send rate limited (429)');
      }

      for (const img of uploadedImages) {
        const imgBody = useReply
          ? {
              msg_type: 'image',
              content: JSON.stringify({ image_key: img.imageKey }),
              ...(replyInThread ? { reply_in_thread: true } : {}),
            }
          : { receive_id: message.chatId, msg_type: 'image', content: JSON.stringify({ image_key: img.imageKey }) };
        await fetchImpl(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(imgBody),
        }).catch(() => {
          /* fail-open: fallback standalone image post is best-effort */
        });
      }
      const fallbackLines: string[] = [];
      if (message.title) fallbackLines.push(message.title);
      if (message.subtitle) fallbackLines.push(message.subtitle);
      const safeBody = sanitizeFeishuCardMarkdown(message.text, { hasUploadedImages: uploadedImages.length > 0 });
      if (safeBody) fallbackLines.push(safeBody);
      const safeFallbackLinks = (message.links ?? []).filter((link) => /^https?:\/\//i.test(link.url));
      if (safeFallbackLinks.length > 0) {
        fallbackLines.push(safeFallbackLinks.map((link) => `🔗 ${link.label}: ${link.url}`).join('\n'));
      }
      if (message.actions && message.actions.length > 0) {
        const kinds = new Set(message.actions.map((a) => a.kind));
        const isZh = isChineseFeishuText(`${message.title ?? ''} ${message.text}`);
        const copy = channelMessages(isZh);
        if (kinds.has('approve') && kinds.has('reject')) {
          fallbackLines.push(copy.feishuFallbackApprove);
        } else if (kinds.has('deploy')) {
          fallbackLines.push(copy.feishuFallbackDeploy);
        }
      }
      if (message.footer?.trim()) fallbackLines.push(message.footer.trim());
      const safeFallbackPortals = (message.brandPortals ?? [])
        .filter((portal) => /^https?:\/\//i.test(portal.url) && !safeFallbackLinks.some((l) => l.url === portal.url))
        .slice(0, 4);
      if (safeFallbackPortals.length > 0) {
        fallbackLines.push(
          `${OPENDESIGN_BRAND.name}\n${safeFallbackPortals.map((p) => `• ${p.label}: ${p.url}`).join('\n')}`,
        );
      }
      const fallbackText = fallbackLines.join('\n\n').trim() || 'Done.';
      const textChunks = chunkChannelText(fallbackText, 4000);
      for (const chunk of textChunks) {
        const textBody = useReply
          ? { msg_type: 'text', content: JSON.stringify({ text: chunk }), ...(replyInThread ? { reply_in_thread: true } : {}) }
          : { receive_id: message.chatId, msg_type: 'text', content: JSON.stringify({ text: chunk }) };
        const fbRes = await fetchWithRetryAfter(fetchImpl, endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(textBody),
        });
        const fbData = (await fbRes.json().catch(() => {
          /* fail-open: non-JSON Feishu fallback response handled via HTTP status below */
          return {};
        })) as { code?: number; msg?: string; data?: { message_id?: string } };
        if (!fbRes.ok || fbData.code !== 0) {
          throw new Error(data.msg || fbData.msg || `Feishu send failed (${res.status})`);
        }
        lastMessageId = fbData.data?.message_id;
      }
      await sendFeishuFiles(endpoint, useReply, message.chatId, token, uploadedFiles, fetchImpl, replyInThread, channel);
      return { messageId: lastMessageId };
    }

    const chunks = chunkChannelText(message.text, 4000);
    for (const chunk of chunks) {
      const body = useReply
        ? { msg_type: 'text', content: JSON.stringify({ text: chunk }), ...(replyInThread ? { reply_in_thread: true } : {}) }
        : { receive_id: message.chatId, msg_type: 'text', content: JSON.stringify({ text: chunk }) };
      const res = await fetchWithRetryAfter(fetchImpl, endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => {
        /* fail-open: non-JSON Feishu text response handled via HTTP status below */
        return {};
      })) as { code?: number; msg?: string; data?: { message_id?: string } };
      if (!res.ok || data.code !== 0) {
        throw new Error(data.msg || `Feishu send failed (${res.status})`);
      }
      lastMessageId = data.data?.message_id;
    }
    await sendFeishuFiles(endpoint, useReply, message.chatId, token, uploadedFiles, fetchImpl, replyInThread, channel);
    return { messageId: lastMessageId };
  },

  async updateMessage(
    channel: DecryptedChannel,
    messageId: string,
    message: OutboundChannelMessage,
    fetchImpl: typeof fetch = fetch,
  ): Promise<void> {
    const token = await getFeishuTenantToken(channel, fetchImpl);
    const base = feishuBaseUrl(channel.config.domain);
    const { uploadedImages, uploadedFiles } = await uploadFeishuMedia(channel, token, message, fetchImpl);
    const card = buildFeishuCardPayload(message, uploadedImages);
    const res = await fetchWithRetryAfter(fetchImpl, `${base}/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: JSON.stringify(card) }),
    });
    const data = (await res.json().catch(() => {
      /* fail-open: non-JSON Feishu PATCH response handled via HTTP status below */
      return {};
    })) as { code?: number; msg?: string };
    if (!res.ok || data.code !== 0) {
      throw new Error(data.msg || `Feishu card update failed (${res.status})`);
    }
    if (uploadedFiles.length > 0) {
      const useReply = Boolean(message.replyToMessageId);
      const replyInThread = useReply && Boolean(message.threadId?.startsWith('omt_'));
      const receiveIdType = message.contextMeta?.receiveIdType === 'open_id' ? 'open_id' : 'chat_id';
      const endpoint = useReply
        ? `${base}/open-apis/im/v1/messages/${encodeURIComponent(message.replyToMessageId!)}/reply`
        : `${base}/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`;
      await sendFeishuFiles(endpoint, useReply, message.chatId, token, uploadedFiles, fetchImpl, replyInThread, channel);
    }
  },

  async addReaction(
    channel: DecryptedChannel,
    target: { chatId: string; messageId: string; threadId?: string },
    emoji: ChannelReactionEmoji,
    fetchImpl: typeof fetch = fetch,
  ): Promise<ChannelReactionHandle | null> {
    try {
      const token = await getFeishuTenantToken(channel, fetchImpl);
      const base = feishuBaseUrl(channel.config.domain);
      const candidates = emoji === 'working'
        ? ['Typing', 'OnIt']
        : emoji === 'waiting'
          ? ['THINKING', 'OnIt']
          : emoji === 'done'
            ? ['DONE', 'OK']
            : ['SWEAT', 'THINKING'];
      for (const emojiType of candidates) {
        const res = await fetchImpl(
          `${base}/open-apis/im/v1/messages/${encodeURIComponent(target.messageId)}/reactions`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ reaction_type: { emoji_type: emojiType } }),
          },
        );
        const data = (await res.json().catch(() => {
          /* fail-open: non-JSON Feishu reaction response tries next emoji candidate */
          return {};
        })) as { code?: number; data?: { reaction_id?: string } };
        if (res.ok && data.code === 0) {
          return { emoji: emojiType, ...(data.data?.reaction_id ? { reactionId: data.data.reaction_id } : {}) };
        }
      }
      return null;
    } catch {
      // fail-open: reaction add is cosmetic
      return null;
    }
  },

  async removeReaction(
    channel: DecryptedChannel,
    target: { chatId: string; messageId: string; threadId?: string },
    handle: ChannelReactionHandle,
    fetchImpl: typeof fetch = fetch,
  ): Promise<void> {
    if (!handle.reactionId) return;
    try {
      const token = await getFeishuTenantToken(channel, fetchImpl);
      const base = feishuBaseUrl(channel.config.domain);
      await fetchImpl(
        `${base}/open-apis/im/v1/messages/${encodeURIComponent(target.messageId)}/reactions/${encodeURIComponent(handle.reactionId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
    } catch {
      // fail-open: reaction cleanup is best-effort
    }
  },
};
