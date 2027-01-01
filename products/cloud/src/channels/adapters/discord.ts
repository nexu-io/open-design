import { chunkChannelText, type ChannelBotIdentity, type ChannelTestResult } from '../../../shared/channels.ts';
import { fetchWithRetryAfter } from '../crypto.ts';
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

const DISCORD_API = 'https://discord.com/api/v10';
// GUILDS (1<<0) | GUILD_MESSAGES (1<<9) | DIRECT_MESSAGES (1<<12) = 4609.
// Covers DMs and @mentioned guild messages without requiring privileged intents.
export const DISCORD_BASE_INTENTS = (1 << 0) | (1 << 9) | (1 << 12);
// Privileged MESSAGE_CONTENT (1<<15) is only requested when reading unmentioned guild messages.
export const DISCORD_MESSAGE_CONTENT_INTENT = 1 << 15;

export function computeDiscordGatewayIntents(config?: { groupRequireMention?: boolean } | null): number {
  return config?.groupRequireMention === false
    ? DISCORD_BASE_INTENTS | DISCORD_MESSAGE_CONTENT_INTENT
    : DISCORD_BASE_INTENTS;
}

const DISCORD_FATAL_CLOSE_CODES = new Set<number>([4004, 4010, 4011, 4012, 4013, 4014]);
const DISCORD_NON_RESUMABLE_CLOSE_CODES = new Set<number>([4007, 4009]);

export {
  buildDiscordMessagePayload,
  extractDiscordSlashAttachments,
  formatDiscordSlashCommandText,
} from './discord-formatters.ts';
import {
  buildDiscordMessagePayload,
  extractDiscordSlashAttachments,
  formatDiscordFatalCloseError,
  formatDiscordSlashCommandText,
  stripDiscordMentions,
  type DiscordSlashInteractionData,
} from './discord-formatters.ts';


export const discordAdapter: ChannelAdapter = {
  platform: 'discord',

  async testConnection(channel: DecryptedChannel, fetchImpl: typeof fetch = fetch): Promise<ChannelTestResult> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) {
      return { ok: false, error: 'Discord Bot Token is required.' };
    }
    try {
      const res = await fetchImpl(`${DISCORD_API}/users/@me`, {
        headers: { Authorization: `Bot ${botToken}` },
      });
      const data = (await res.json().catch(() => {
        /* fail-open: non-JSON Discord auth error falls back to HTTP status */
        return {};
      })) as {
        id?: string;
        username?: string;
        global_name?: string;
        message?: string;
      };
      if (!res.ok || !data.id) {
        return { ok: false, error: data.message || `Discord auth failed (${res.status})` };
      }
      const botIdentity: ChannelBotIdentity = {
        botId: data.id,
        botUsername: data.username,
        botName: data.global_name || data.username,
      };
      return {
        ok: true,
        botIdentity,
        message: `Connected as @${data.username ?? data.id}`,
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Discord connection failed.' };
    }
  },

  async startTransport(
    channel: DecryptedChannel,
    callbacks: AdapterInboundCallbacks,
    options?: AdapterRuntimeOptions,
  ): Promise<ActiveChannelTransport> {
    const fetchImpl = options?.fetchImpl ?? fetch;
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) {
      throw new Error('Discord Bot Token is required for Gateway mode.');
    }

    let stopped = false;
    let activeWs: WebSocket | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = 2000;
    let seq: number | null = null;
    let sessionId: string | null = null;
    let resumeUrl: string | null = null;
    let botUserId = channel.botIdentity?.botId;

    const clearTimers = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = async (useResume: boolean, statusDetail: string | null = null) => {
      if (stopped || options?.signal?.aborted) return;
      try {
        await callbacks.onStatus?.('connecting', statusDetail);
        let wsUrl = useResume && resumeUrl ? resumeUrl : '';
        if (!wsUrl) {
          const gwRes = await fetchImpl(`${DISCORD_API}/gateway/bot`, {
            headers: { Authorization: `Bot ${botToken}` },
          });
          const gwData = (await gwRes.json().catch(() => {
            /* fail-open: non-JSON Discord gateway lookup error falls back to HTTP status */
            return {};
          })) as { url?: string; message?: string };
          if (!gwRes.ok || !gwData.url) {
            const message = gwData.message?.trim() || `Discord gateway lookup failed (${gwRes.status})`;
            const gatewayErr = new Error(message) as Error & { status?: number };
            gatewayErr.status = gwRes.status;
            throw gatewayErr;
          }
          wsUrl = gwData.url;
        }
        const finalUrl = `${wsUrl.replace(/\/+$/, '')}/?v=10&encoding=json`;
        if (stopped || options?.signal?.aborted) return;

        const ws = new WebSocket(finalUrl);
        activeWs = ws;
        let readyOrResumed = false;

        ws.addEventListener('message', (evt) => {
          if (stopped || activeWs !== ws) return;
          if (typeof evt.data !== 'string') return;
          let payload: { op: number; s?: number | null; t?: string | null; d?: Record<string, unknown> };
          try {
            payload = JSON.parse(evt.data) as typeof payload;
          } catch {
            // fail-open: ignore malformed WebSocket frames
            return;
          }
          if (typeof payload.s === 'number') seq = payload.s;

          if (payload.op === 10) {
            const intervalMs = Math.max(10_000, Number(payload.d?.heartbeat_interval ?? 41_250));
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            const sendHeartbeat = () => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ op: 1, d: seq }));
              }
            };
            heartbeatTimer = setInterval(sendHeartbeat, intervalMs);
            if (typeof (heartbeatTimer as unknown as { unref?: () => void }).unref === 'function') {
              (heartbeatTimer as unknown as { unref: () => void }).unref();
            }
            if (useResume && sessionId && seq !== null) {
              ws.send(JSON.stringify({ op: 6, d: { token: botToken, session_id: sessionId, seq } }));
            } else {
              ws.send(JSON.stringify({
                op: 2,
                d: {
                  token: botToken,
                  intents: computeDiscordGatewayIntents(channel.config),
                  properties: { os: 'linux', browser: 'opendesign', device: 'opendesign' },
                },
              }));
            }
          } else if (payload.op === 1) {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: 1, d: seq }));
            }
          } else if (payload.op === 7) {
            try { ws.close(); } catch { /* fail-open: socket may already be closed */ }
          } else if (payload.op === 9) {
            sessionId = null;
            seq = null;
            try { ws.close(); } catch { /* fail-open: socket may already be closed */ }
          } else if (payload.op === 0 && payload.t === 'READY' && payload.d) {
            readyOrResumed = true;
            backoffMs = 2000;
            const user = payload.d.user as { id?: string; username?: string; global_name?: string } | undefined;
            botUserId = user?.id;
            sessionId = typeof payload.d.session_id === 'string' ? payload.d.session_id : null;
            resumeUrl = typeof payload.d.resume_gateway_url === 'string' ? payload.d.resume_gateway_url : null;
            void callbacks.onStatus?.('connected', null, user ? {
              botId: user.id,
              botUsername: user.username,
              botName: user.global_name || user.username,
            } : undefined);
          } else if (payload.op === 0 && payload.t === 'RESUMED') {
            readyOrResumed = true;
            backoffMs = 2000;
            void callbacks.onStatus?.('connected', null);
          } else if (payload.op === 0 && payload.t === 'INTERACTION_CREATE' && payload.d) {
            const interaction = payload.d;
            const interactionId = typeof interaction.id === 'string' ? interaction.id : '';
            const token = typeof interaction.token === 'string' ? interaction.token : '';
            const interactionType = typeof interaction.type === 'number' ? interaction.type : undefined;
            const data = interaction.data as ({
              custom_id?: string;
              component_type?: number;
            } & DiscordSlashInteractionData) | undefined;
            if (!interactionId || !token || !data) return;
            const member = interaction.member as { user?: { id?: string; username?: string; bot?: boolean } } | undefined;
            const user = member?.user ?? interaction.user as { id?: string; username?: string; bot?: boolean } | undefined;
            if (!user || user.bot) return;
            const chatId = String((interaction.message as { channel_id?: string } | undefined)?.channel_id ?? interaction.channel_id ?? '');
            if (!chatId) return;

            if (
              interactionType === 2
              || (interactionType === undefined && !data.custom_id && typeof data.name === 'string' && data.name.trim())
            ) {
              const slashText = formatDiscordSlashCommandText(data);
              if (!slashText) return;
              const slashAttachments = extractDiscordSlashAttachments(data);
              const applicationId = typeof interaction.application_id === 'string' && interaction.application_id.trim()
                ? interaction.application_id.trim()
                : (channel.credentials.applicationId?.trim() || botUserId);
              void (async () => {
                // Discord requires an interaction callback ACK within 3 seconds before webhook edits.
                let acked = false;
                try {
                  const ackRes = await fetchImpl(`${DISCORD_API}/interactions/${encodeURIComponent(interactionId)}/${encodeURIComponent(token)}/callback`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ type: 5 }),
                  });
                  acked = ackRes.ok;
                } catch {
                  /* fail-open: fall back to bot channel message if deferred ACK failed */
                }
                try {
                  await callbacks.onInbound({
                    channelId: channel.id,
                    platform: 'discord',
                    eventId: interactionId,
                    chatId,
                    threadKey: chatId,
                    senderId: user.id ?? 'unknown',
                    senderName: user.username,
                    chatType: interaction.guild_id ? 'group' : 'dm',
                    isMentioned: true,
                    text: slashText,
                    ...(slashAttachments ? { attachments: slashAttachments } : {}),
                    ...(acked
                      ? {
                          contextMeta: {
                            interactionToken: token,
                            ...(applicationId ? { applicationId } : {}),
                          },
                        }
                      : {}),
                  });
                } catch {
                  if (acked && applicationId) {
                    await fetchImpl(
                      `${DISCORD_API}/webhooks/${encodeURIComponent(applicationId)}/${encodeURIComponent(token)}/messages/@original`,
                      {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ content: 'Command failed. Please try again.' }),
                      },
                    ).catch(() => {
                      /* fail-open: best-effort error fallback on deferred slash interaction */
                    });
                  }
                }
              })();
              return;
            }

            if (!data.custom_id || data.component_type !== 2) return;
            const parts = data.custom_id.split(':');
            const kind = parts.shift();
            if (
              kind !== 'approve'
              && kind !== 'reject'
              && kind !== 'deploy'
              && kind !== 'pairing_approve'
              && kind !== 'pairing_reject'
            ) return;
            const parsedSessionId = parts.length >= 2 ? parts.shift() : undefined;
            const targetId = parts.join(':');
            if (!targetId) return;
            const sourceMessageId = typeof (interaction.message as { id?: unknown } | undefined)?.id === 'string'
              ? String((interaction.message as { id: string }).id)
              : undefined;
            void fetchImpl(`${DISCORD_API}/interactions/${encodeURIComponent(interactionId)}/${encodeURIComponent(token)}/callback`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 6 }),
            }).catch(() => {
              /* fail-open: interaction deferred ACK is best-effort */
            });
            void callbacks.onInbound({
              channelId: channel.id, platform: 'discord', eventId: interactionId,
              chatId, threadKey: chatId, messageId: interactionId,
              senderId: user.id ?? 'unknown', senderName: user.username,
              chatType: interaction.guild_id ? 'group' : 'dm',
              isMentioned: true,
              text: kind === 'pairing_approve' || kind === 'pairing_reject' ? '' : `/${kind}`,
              ...(sourceMessageId ? { contextMeta: { sourceMessageId } } : {}),
              interactionAction: {
                kind,
                targetId,
                ...(parsedSessionId ? { sessionId: parsedSessionId } : {}),
              },
            }).catch(() => {
              /* fail-open: inbound router logs and handles errors */
            });
          } else if (payload.op === 0 && payload.t === 'MESSAGE_CREATE' && payload.d) {
            const msg = payload.d;
            const author = msg.author as { id?: string; username?: string; bot?: boolean } | undefined;
            if (!author || author.bot) return;
            const chatId = String(msg.channel_id ?? '');
            const messageId = String(msg.id ?? '');
            if (!chatId || !messageId) return;
            const guildId = typeof msg.guild_id === 'string' ? msg.guild_id : undefined;
            const chatType: 'dm' | 'group' = guildId ? 'group' : 'dm';
            const mentions = Array.isArray(msg.mentions) ? (msg.mentions as Array<{ id?: string }>) : [];
            const isMentioned = chatType === 'dm'
              || (botUserId ? mentions.some((m) => m.id === botUserId) : false);
            const rawContent = typeof msg.content === 'string' ? msg.content : '';
            const text = stripDiscordMentions(rawContent, botUserId);
            const attachments = Array.isArray(msg.attachments)
              ? (msg.attachments as Array<{ filename?: string; content_type?: string; url?: string }>)
                  .filter((a) => typeof a.url === 'string')
                  .slice(0, 5)
                  .map((a) => ({
                    filename: a.filename || 'attachment',
                    mimeType: a.content_type || 'application/octet-stream',
                    url: a.url,
                  }))
              : undefined;
            if (!text && (!attachments || attachments.length === 0)) return;
            const inbound: InboundChannelEvent = {
              channelId: channel.id,
              platform: 'discord',
              eventId: messageId,
              chatId,
              threadKey: chatId,
              messageId,
              senderId: author.id ?? 'unknown',
              senderName: author.username,
              chatType,
              isMentioned,
              text: text || 'Please inspect the attached file(s).',
              ...(attachments && attachments.length > 0 ? { attachments } : {}),
            };
            void callbacks.onInbound(inbound).catch(() => {
              /* fail-open: inbound router logs and handles errors */
            });
          }
        });

        ws.addEventListener('close', (evt) => {
          if (activeWs !== ws) return;
          clearTimers();
          if (stopped || options?.signal?.aborted) return;
          const closeEvt = evt as { code?: unknown; reason?: unknown };
          const code = typeof closeEvt.code === 'number' ? closeEvt.code : undefined;
          const reason = typeof closeEvt.reason === 'string' ? closeEvt.reason.trim() : '';
          if (code !== undefined && DISCORD_FATAL_CLOSE_CODES.has(code)) {
            // Stop blind reconnect loops on fatal Gateway close codes (e.g. 4014 Disallowed intent, 4004 Auth failed).
            stopped = true;
            const fatalMsg = formatDiscordFatalCloseError(code, reason);
            const permanentCredErr = classifyPermanentGatewayCredentialError(fatalMsg, { platform: 'discord' });
            void callbacks.onStatus?.('error', fatalMsg, undefined, {
              permanentCredentialError: permanentCredErr,
            });
            return;
          }
          const detail = code !== undefined
            ? `Discord Gateway closed (${code}${reason ? `: ${reason}` : ''}); reconnecting...`
            : 'Discord Gateway closed; reconnecting...';
          void callbacks.onStatus?.('connecting', detail);
          if (
            (code !== undefined && DISCORD_NON_RESUMABLE_CLOSE_CODES.has(code))
            || (useResume && !readyOrResumed)
          ) {
            sessionId = null;
            resumeUrl = null;
            seq = null;
          }
          const canResume = Boolean(sessionId && resumeUrl);
          reconnectTimer = setTimeout(() => {
            void connect(canResume, detail);
          }, backoffMs);
          backoffMs = Math.min(60_000, backoffMs * 2);
        });

        ws.addEventListener('error', () => {
          if (stopped || activeWs !== ws || options?.signal?.aborted) return;
          void callbacks.onStatus?.('error', 'Discord Gateway WebSocket error');
        });
      } catch (error) {
        clearTimers();
        if (stopped || options?.signal?.aborted) return;
        const msg = error instanceof Error ? error.message : 'Discord Gateway failed';
        const httpStatus =
          error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
            ? (error as { status: number }).status
            : undefined;
        const permanentCredErr = classifyPermanentGatewayCredentialError(error, {
          platform: 'discord',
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
          void connect(false);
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
    await connect(false);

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

  async sendTyping(
    channel: DecryptedChannel,
    target: { chatId: string },
    fetchImpl: typeof fetch = fetch,
  ): Promise<void> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) return;
    await fetchImpl(`${DISCORD_API}/channels/${encodeURIComponent(target.chatId)}/typing`, {
      method: 'POST',
      headers: { Authorization: `Bot ${botToken}` },
    }).catch(() => {
      /* fail-open: typing indicator is cosmetic */
    });
  },

  async sendMessage(
    channel: DecryptedChannel,
    message: OutboundChannelMessage,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ messageId?: string }> {
    const interactionToken = typeof message.contextMeta?.interactionToken === 'string'
      ? message.contextMeta.interactionToken
      : undefined;
    const applicationId = typeof message.contextMeta?.applicationId === 'string'
      ? message.contextMeta.applicationId
      : channel.credentials.applicationId;

    const botToken = channel.credentials.botToken?.trim();
    const { embeds, components } = buildDiscordMessagePayload(message);
    const files = (message.media ?? []).filter((m) => Boolean(m.bytes)).slice(0, 3);

    if (interactionToken && applicationId) {
      const chunks = chunkChannelText(message.text, 2000);
      if (chunks.length === 0) chunks.push(message.title ?? 'Done.');
      const isSingle = chunks.length === 1;
      let lastId: string | undefined;
      let webhookExpired = false;

      for (let i = 0; i < chunks.length; i += 1) {
        const isFirst = i === 0;
        const isLast = i === chunks.length - 1;
        const url = isFirst
          ? `${DISCORD_API}/webhooks/${encodeURIComponent(applicationId)}/${encodeURIComponent(interactionToken)}/messages/@original`
          : `${DISCORD_API}/webhooks/${encodeURIComponent(applicationId)}/${encodeURIComponent(interactionToken)}`;
        const bodyPayload: Record<string, unknown> = {
          content: chunks[i],
          ...(isFirst && !isSingle
            ? { embeds: [], components: [] }
            : {
                ...(isLast && embeds ? { embeds } : {}),
                ...(isLast && components ? { components } : {}),
              }),
        };
        const chunkFiles = isLast ? files : [];
        let res: Response;
        if (chunkFiles.length > 0) {
          const form = new FormData();
          form.append('payload_json', JSON.stringify(bodyPayload));
          chunkFiles.forEach((f, idx) => {
            form.append(`files[${idx}]`, new Blob([new Uint8Array(f.bytes!)], { type: f.mimeType }), f.filename);
          });
          res = await fetchWithRetryAfter(fetchImpl, url, {
            method: isFirst ? 'PATCH' : 'POST',
            body: form,
          });
        } else {
          res = await fetchWithRetryAfter(fetchImpl, url, {
            method: isFirst ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyPayload),
          });
        }
        if (!res.ok) {
          // Interaction tokens expire after 15 minutes; fall back to bot channel delivery if available.
          if (isFirst && (res.status === 401 || res.status === 404) && botToken) {
            webhookExpired = true;
            break;
          }
          throw new Error(`Discord interaction reply failed (${res.status})`);
        }
        const data = (await res.json().catch(() => {
          /* fail-open: optional interaction message ID parse */
          return {};
        })) as { id?: string };
        lastId = data.id ?? lastId;
      }
      if (!webhookExpired) {
        return { messageId: lastId };
      }
    }

    if (!botToken) throw new Error('Discord Bot Token is required to send messages.');

    const chunks = chunkChannelText(message.text, 2000);
    if (chunks.length === 0) chunks.push(message.title ?? 'Done.');
    let lastId: string | undefined;

    for (let i = 0; i < chunks.length; i += 1) {
      const isLast = i === chunks.length - 1;
      const bodyPayload: Record<string, unknown> = {
        content: chunks[i],
        ...(i === 0 && message.replyToMessageId
          ? { message_reference: { message_id: message.replyToMessageId, fail_if_not_exists: false } }
          : {}),
        ...(isLast && embeds ? { embeds } : {}),
        ...(isLast && components ? { components } : {}),
      };

      const chunkFiles = isLast ? files : [];
      let res: Response;
      if (chunkFiles.length > 0) {
        const form = new FormData();
        form.append('payload_json', JSON.stringify(bodyPayload));
        chunkFiles.forEach((f, idx) => {
          form.append(`files[${idx}]`, new Blob([new Uint8Array(f.bytes!)], { type: f.mimeType }), f.filename);
        });
        res = await fetchWithRetryAfter(fetchImpl, `${DISCORD_API}/channels/${encodeURIComponent(message.chatId)}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bot ${botToken}` },
          body: form,
        });
      } else {
        res = await fetchWithRetryAfter(fetchImpl, `${DISCORD_API}/channels/${encodeURIComponent(message.chatId)}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => {
          /* fail-open: non-JSON Discord error body */
          return {};
        })) as { message?: string };
        throw new Error(err.message || `Discord send failed (${res.status})`);
      }
      const data = (await res.json().catch(() => {
        /* fail-open: optional message ID parse */
        return {};
      })) as { id?: string };
      lastId = data.id;
    }
    return { messageId: lastId };
  },

  async updateMessage(
    channel: DecryptedChannel,
    messageId: string,
    message: OutboundChannelMessage,
    fetchImpl: typeof fetch = fetch,
  ): Promise<void> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) return;
    const { embeds, components } = buildDiscordMessagePayload(message);
    const rawContent = message.title && !embeds ? `**${message.title}**\n\n${message.text}` : message.text;
    const chunks = chunkChannelText(rawContent, 2000);
    if (chunks.length === 0) chunks.push(message.title ?? 'Done.');
    const files = (message.media ?? []).filter((m) => Boolean(m.bytes)).slice(0, 3);

    const sendPayload = async (
      url: string,
      method: 'PATCH' | 'POST',
      bodyPayload: Record<string, unknown>,
      attachFiles: typeof files,
    ) => {
      let res: Response;
      if (attachFiles.length > 0) {
        const form = new FormData();
        form.append('payload_json', JSON.stringify(bodyPayload));
        attachFiles.forEach((f, idx) => {
          form.append(`files[${idx}]`, new Blob([new Uint8Array(f.bytes!)], { type: f.mimeType }), f.filename);
        });
        res = await fetchWithRetryAfter(fetchImpl, url, {
          method,
          headers: { Authorization: `Bot ${botToken}` },
          body: form,
        });
      } else {
        res = await fetchWithRetryAfter(fetchImpl, url, {
          method,
          headers: { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
      }
      if (!res.ok) {
        throw new Error(method === 'PATCH' ? `Discord edit failed (${res.status})` : `Discord send failed (${res.status})`);
      }
    };

    const isSingle = chunks.length === 1;
    await sendPayload(
      `${DISCORD_API}/channels/${encodeURIComponent(message.chatId)}/messages/${encodeURIComponent(messageId)}`,
      'PATCH',
      {
        content: chunks[0],
        ...(isSingle
          ? {
              ...(embeds ? { embeds } : {}),
              ...(components ? { components } : {}),
            }
          : { embeds: [], components: [] }),
      },
      isSingle ? files : [],
    );

    for (let i = 1; i < chunks.length; i += 1) {
      const isLast = i === chunks.length - 1;
      await sendPayload(
        `${DISCORD_API}/channels/${encodeURIComponent(message.chatId)}/messages`,
        'POST',
        {
          content: chunks[i],
          ...(isLast && embeds ? { embeds } : {}),
          ...(isLast && components ? { components } : {}),
        },
        isLast ? files : [],
      );
    }
  },

  async addReaction(
    channel: DecryptedChannel,
    target: { chatId: string; messageId: string; threadId?: string },
    emoji: ChannelReactionEmoji,
    fetchImpl: typeof fetch = fetch,
  ): Promise<ChannelReactionHandle | null> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) return null;
    const glyph = emoji === 'working' ? '👀' : emoji === 'waiting' ? '🤔' : emoji === 'done' ? '✅' : '⚠️';
    try {
      const res = await fetchImpl(
        `${DISCORD_API}/channels/${encodeURIComponent(target.chatId)}/messages/${encodeURIComponent(target.messageId)}/reactions/${encodeURIComponent(glyph)}/@me`,
        {
          method: 'PUT',
          headers: { Authorization: `Bot ${botToken}` },
        },
      );
      return res.ok ? { emoji: glyph } : null;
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
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) return;
    await fetchImpl(
      `${DISCORD_API}/channels/${encodeURIComponent(target.chatId)}/messages/${encodeURIComponent(target.messageId)}/reactions/${encodeURIComponent(handle.emoji)}/@me`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bot ${botToken}` },
      },
    ).catch(() => {
      /* fail-open: reaction removal is cosmetic */
    });
  },
};
