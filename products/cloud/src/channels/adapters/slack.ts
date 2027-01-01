import { chunkChannelText, type ChannelBotIdentity, type ChannelTestResult } from '../../../shared/channels.ts';
import { OPENDESIGN_BRAND } from '../brand.ts';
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

const SLACK_API = 'https://slack.com/api';

const SLACK_AUTH_ERROR_CODES = new Set([
  'invalid_auth',
  'not_authed',
  'token_revoked',
  'token_expired',
  'account_inactive',
  'invalid_app_token',
  'missing_scope',
  'not_allowed_token_type',
]);

function formatSlackEndpointError(
  endpoint: 'auth.test' | 'apps.connections.open',
  tokenKind: 'Bot Token' | 'App Token',
  errorCode: string | undefined,
  status: number,
): string {
  const trimmed = errorCode?.trim();
  if (status === 408 || status === 429 || status >= 500) {
    return trimmed || `Slack API failed (${status})`;
  }
  if (trimmed && SLACK_AUTH_ERROR_CODES.has(trimmed.toLowerCase())) {
    return `Slack ${tokenKind} error (${endpoint}): ${trimmed}`;
  }
  if (status === 401 || status === 403) {
    return trimmed
      ? `Slack ${tokenKind} error (${endpoint}): ${trimmed}`
      : `Slack ${tokenKind} unauthorized (${status})`;
  }
  return trimmed || `Slack API failed (${status})`;
}

function stripSlackMentions(text: string): string {
  return text.replace(/<@[A-Z0-9]+>/g, '').replace(/\s{2,}/g, ' ').trim();
}

function parseSlackEvent(
  channel: DecryptedChannel,
  event: Record<string, unknown>,
  eventId: string,
): InboundChannelEvent | null {
  const type = String(event.type ?? '');
  if (event.bot_id || event.subtype === 'bot_message' || event.subtype === 'message_changed') {
    return null;
  }
  if (type !== 'app_mention' && type !== 'message') return null;

  const chatId = String(event.channel ?? '');
  const senderId = String(event.user ?? '');
  const ts = typeof event.ts === 'string' ? event.ts : undefined;
  const threadTs = typeof event.thread_ts === 'string' ? event.thread_ts : undefined;
  const rawText = typeof event.text === 'string' ? event.text : '';
  const text = stripSlackMentions(rawText);
  if (!chatId || !senderId || !text) return null;

  const channelType = String(event.channel_type ?? '');
  const chatType: 'dm' | 'group' = channelType === 'im' ? 'dm' : 'group';
  const isMentioned = chatType === 'dm' || type === 'app_mention';
  const effectiveThreadTs = threadTs || (chatType === 'group' ? ts : undefined);

  return {
    channelId: channel.id,
    platform: 'slack',
    eventId: eventId || `${chatId}:${ts ?? Date.now()}`,
    chatId,
    threadKey: effectiveThreadTs ? `${chatId}:${effectiveThreadTs}` : chatId,
    threadId: effectiveThreadTs,
    messageId: ts,
    senderId,
    chatType,
    isMentioned,
    text,
  };
}

export function buildSlackBlocks(message: OutboundChannelMessage): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  blocks.push({
    type: 'header',
    text: { type: 'plain_text', text: (message.title?.trim() || OPENDESIGN_BRAND.name).slice(0, 150) },
  });

  const metaParts: string[] = [];
  if (message.subtitle?.trim()) metaParts.push(`*${message.subtitle.trim()}*`);
  if (message.statusLabel?.trim()) metaParts.push(message.statusLabel.trim());
  if (metaParts.length > 0) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: metaParts.join(' · ').slice(0, 300) }],
    });
  }

  blocks.push({
    type: 'section',
    text: { type: 'mrkdwn', text: (message.text || ' ').slice(0, 3000) },
  });

  const actionElements: Array<Record<string, unknown>> = [];
  const blockLocale = typeof message.contextMeta?.locale === 'string' ? message.contextMeta.locale : undefined;
  for (const act of (message.actions ?? []).slice(0, 3)) {
    actionElements.push({
      type: 'button',
      text: { type: 'plain_text', text: act.label.slice(0, 75) },
      action_id: `om_${act.kind}_${act.id}`.slice(0, 200),
      value: JSON.stringify({
        kind: act.kind,
        targetId: act.id,
        ...(act.sessionId ? { sessionId: act.sessionId } : {}),
        ...(blockLocale ? { locale: blockLocale } : {}),
      }),
      style: act.kind === 'approve' || act.kind === 'deploy' || act.kind === 'pairing_approve' ? 'primary' : 'danger',
    });
  }
  for (const link of (message.links ?? []).filter((l) => /^https?:\/\//i.test(l.url)).slice(0, 4)) {
    actionElements.push({
      type: 'button',
      text: { type: 'plain_text', text: link.label.slice(0, 75) },
      url: link.url,
    });
  }
  if (actionElements.length > 0) {
    blocks.push({ type: 'divider' });
    for (let i = 0; i < actionElements.length; i += 5) {
      blocks.push({ type: 'actions', elements: actionElements.slice(i, i + 5) });
    }
  }

  const footerParts: string[] = [];
  if (message.footer?.trim()) footerParts.push(message.footer.trim().slice(0, 220));
  const safePortals = (message.brandPortals ?? [])
    .filter((p) => /^https?:\/\//i.test(p.url))
    .slice(0, 6);
  if (safePortals.length > 0) {
    const portalLine = safePortals
      .map((p) => `<${p.url}|${p.label.replace(/[<>|]/g, '').trim()}>`)
      .join(' · ');
    footerParts.push(`<${OPENDESIGN_BRAND.websiteUrl}|${OPENDESIGN_BRAND.name}> · ${OPENDESIGN_BRAND.slogan} · ${portalLine}`);
  } else if (message.footer?.trim()) {
    footerParts.push(`<${OPENDESIGN_BRAND.websiteUrl}|${OPENDESIGN_BRAND.name}> · ${OPENDESIGN_BRAND.slogan}`);
  }
  if (footerParts.length > 0) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: footerParts.join('\n').slice(0, 2000) }],
    });
  }

  return blocks;
}

async function uploadSlackFile(
  botToken: string,
  channelId: string,
  threadTs: string | undefined,
  bytes: Buffer,
  filename: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const urlRes = await fetchImpl(`${SLACK_API}/files.getUploadURLExternal`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${botToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ filename, length: String(bytes.byteLength) }),
  });
  const urlData = (await urlRes.json().catch(() => /* fail-open: skip upload if URL response is non-JSON */ ({}))) as { ok?: boolean; upload_url?: string; file_id?: string };
  if (!urlRes.ok || !urlData.ok || !urlData.upload_url || !urlData.file_id) return;

  await fetchImpl(urlData.upload_url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  });

  await fetchImpl(`${SLACK_API}/files.completeUploadExternal`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      files: [{ id: urlData.file_id, title: filename }],
      channel_id: channelId,
      ...(threadTs ? { thread_ts: threadTs } : {}),
    }),
  });
}

export const slackAdapter: ChannelAdapter = {
  platform: 'slack',

  async testConnection(channel: DecryptedChannel, fetchImpl: typeof fetch = fetch): Promise<ChannelTestResult> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) {
      return { ok: false, error: 'Slack Bot Token (xoxb-...) is required.' };
    }
    try {
      const authRes = await fetchImpl(`${SLACK_API}/auth.test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
      });
      const authData = (await authRes.json().catch(() => /* fail-open: fallback to status code on non-JSON response */ ({}))) as {
        ok?: boolean;
        error?: string;
        user_id?: string;
        user?: string;
        team?: string;
      };
      if (!authRes.ok || !authData.ok) {
        return {
          ok: false,
          error: formatSlackEndpointError('auth.test', 'Bot Token', authData.error, authRes.status),
        };
      }

      {
        const appToken = channel.credentials.appToken?.trim();
        if (!appToken) {
          return { ok: false, error: 'Slack App Token (xapp-...) is required for Socket Mode.' };
        }
        const openRes = await fetchImpl(`${SLACK_API}/apps.connections.open`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${appToken}`, 'Content-Type': 'application/json' },
        });
        const openData = (await openRes.json().catch(() => /* fail-open: fallback to status code on non-JSON response */ ({}))) as { ok?: boolean; error?: string };
        if (!openRes.ok || !openData.ok) {
          return {
            ok: false,
            error: formatSlackEndpointError('apps.connections.open', 'App Token', openData.error, openRes.status),
          };
        }
      }

      const botIdentity: ChannelBotIdentity = {
        botId: authData.user_id,
        botUsername: authData.user,
        botName: authData.user,
        teamName: authData.team,
      };
      return {
        ok: true,
        botIdentity,
        message: authData.team
          ? `Connected to ${authData.team} as @${authData.user ?? authData.user_id}`
          : `Connected as @${authData.user ?? authData.user_id}`,
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Slack connection failed.' };
    }
  },

  async startTransport(
    channel: DecryptedChannel,
    callbacks: AdapterInboundCallbacks,
    options?: AdapterRuntimeOptions,
  ): Promise<ActiveChannelTransport> {
    const fetchImpl = options?.fetchImpl ?? fetch;
    const appToken = channel.credentials.appToken?.trim();
    const botToken = channel.credentials.botToken?.trim();
    if (!appToken) {
      throw new Error('Slack App Token (xapp-...) is required for Socket Mode.');
    }

    let stopped = false;
    let activeWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = 2000;
    let cachedBotIdentity: ChannelBotIdentity | undefined = channel.botIdentity ?? undefined;
    let identityProbePromise: Promise<ChannelBotIdentity | undefined> | null = null;

    const probeBotIdentity = (): Promise<ChannelBotIdentity | undefined> => {
      if (cachedBotIdentity?.botId) return Promise.resolve(cachedBotIdentity);
      if (!botToken) return Promise.resolve(undefined);
      if (identityProbePromise) return identityProbePromise;
      identityProbePromise = (async () => {
        try {
          const authRes = await fetchImpl(`${SLACK_API}/auth.test`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
            signal: options?.signal,
          });
          const authData = (await authRes.json().catch(() => {
            // fail-open: Slack auth.test non-JSON body never blocks Socket Mode connect.
            return {};
          })) as {
            ok?: boolean;
            user_id?: string;
            user?: string;
            bot_id?: string;
            team?: string;
          };
          if (!authRes.ok || !authData.ok) return undefined;
          const identity: ChannelBotIdentity = {
            ...(authData.user_id || authData.bot_id ? { botId: authData.user_id ?? authData.bot_id } : {}),
            ...(authData.user ? { botUsername: authData.user, botName: authData.user } : {}),
            ...(authData.team ? { teamName: authData.team } : {}),
          };
          cachedBotIdentity = identity;
          return identity;
        } catch {
          // fail-open: Slack auth.test probe is best-effort and never blocks Socket Mode connect.
          return undefined;
        } finally {
          identityProbePromise = null;
        }
      })();
      return identityProbePromise;
    };

    const connect = async () => {
      if (stopped || options?.signal?.aborted) return;
      try {
        await callbacks.onStatus?.('connecting', null);
        // Kick off auth.test probe in parallel so it never blocks Socket Mode open.
        const identityPromise = probeBotIdentity();
        const openRes = await fetchImpl(`${SLACK_API}/apps.connections.open`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${appToken}`, 'Content-Type': 'application/json' },
        });
        const openData = (await openRes.json().catch(() => /* fail-open: fallback to status code on non-JSON response */ ({}))) as {
          ok?: boolean;
          url?: string;
          error?: string;
        };
        if (!openRes.ok || !openData.ok || !openData.url) {
          const openErr = new Error(
            formatSlackEndpointError('apps.connections.open', 'App Token', openData.error, openRes.status),
          ) as Error & { status?: number };
          openErr.status = openRes.status;
          throw openErr;
        }
        if (stopped || options?.signal?.aborted) return;

        const ws = new WebSocket(openData.url);
        activeWs = ws;

        ws.addEventListener('open', () => {
          backoffMs = 2000;
          if (cachedBotIdentity) {
            void callbacks.onStatus?.('connected', null, cachedBotIdentity);
            return;
          }
          void callbacks.onStatus?.('connected', null);
          void identityPromise.then((identity) => {
            if (!identity || stopped || activeWs !== ws) return;
            void callbacks.onStatus?.('connected', null, identity);
          });
        });

        ws.addEventListener('message', (evt) => {
          if (typeof evt.data !== 'string') return;
          let env: {
            envelope_id?: string;
            type?: string;
            payload?: Record<string, unknown>;
          };
          try {
            env = JSON.parse(evt.data) as typeof env;
          } catch {
            // fail-open: ignore malformed Socket Mode frames.
            return;
          }
          if (env.envelope_id && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ envelope_id: env.envelope_id }));
          }
          if (env.type === 'disconnect') {
            try { ws.close(); } catch { /* noop */ }
            return;
          }
          if (env.type === 'events_api' && env.payload?.event && typeof env.payload.event === 'object') {
            const inbound = parseSlackEvent(
              channel,
              env.payload.event as Record<string, unknown>,
              String(env.payload.event_id ?? env.envelope_id ?? ''),
            );
            if (inbound) {
              void callbacks.onInbound(inbound).catch(() => {
                // fail-open: inbound router errors are logged inside router.
              });
            }
          } else if (env.type === 'interactive' && env.payload) {
            const actions = env.payload.actions as Array<{ value?: string }> | undefined;
            const firstVal = actions?.[0]?.value;
            const user = env.payload.user as { id?: string; username?: string } | undefined;
            const ch = env.payload.channel as { id?: string } | undefined;
            const msg = env.payload.message as { ts?: string; thread_ts?: string } | undefined;
            if (firstVal && ch?.id) {
              try {
                const parsed = JSON.parse(firstVal) as { kind?: string; targetId?: string; sessionId?: string; locale?: string };
                if (
                  parsed.kind === 'approve'
                  || parsed.kind === 'reject'
                  || parsed.kind === 'deploy'
                  || parsed.kind === 'pairing_approve'
                  || parsed.kind === 'pairing_reject'
                ) {
                  const isPairingAction = parsed.kind === 'pairing_approve' || parsed.kind === 'pairing_reject';
                  const inbound: InboundChannelEvent = {
                    channelId: channel.id,
                    platform: 'slack',
                    eventId: env.envelope_id ?? String(Date.now()),
                    chatId: ch.id,
                    threadKey: msg?.thread_ts ? `${ch.id}:${msg.thread_ts}` : ch.id,
                    threadId: msg?.thread_ts ?? msg?.ts,
                    ...(msg?.ts ? { messageId: msg.ts } : {}),
                    senderId: user?.id ?? 'unknown',
                    senderName: user?.username,
                    chatType: ch.id.startsWith('D') ? 'dm' : 'group',
                    isMentioned: true,
                    text: isPairingAction ? '' : (parsed.targetId ? `/${parsed.kind} ${parsed.targetId}` : `/${parsed.kind}`),
                    ...(parsed.locale ? { contextMeta: { locale: parsed.locale } } : {}),
                    interactionAction: {
                      kind: parsed.kind,
                      targetId: parsed.targetId,
                      ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
                    },
                  };
                  void callbacks.onInbound(inbound).catch(() => {
                    // fail-open: inbound router errors are logged inside router.
                  });
                }
              } catch {
                // fail-open: ignore malformed button values.
              }
            }
          }
        });

        ws.addEventListener('close', () => {
          if (stopped || options?.signal?.aborted) return;
          void callbacks.onStatus?.('connecting', 'Slack Socket disconnected; reconnecting...');
          reconnectTimer = setTimeout(() => {
            void connect();
          }, backoffMs);
          backoffMs = Math.min(60_000, backoffMs * 2);
        });

        ws.addEventListener('error', () => {
          void callbacks.onStatus?.('error', 'Slack Socket Mode error');
        });
      } catch (error) {
        if (stopped || options?.signal?.aborted) return;
        const msg = error instanceof Error ? error.message : 'Slack Socket Mode failed';
        const httpStatus =
          error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
            ? (error as { status: number }).status
            : undefined;
        const permanentCredErr = classifyPermanentGatewayCredentialError(error, {
          platform: 'slack',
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
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try { activeWs?.close(); } catch { /* noop */ }
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });
    await connect();

    return {
      async stop() {
        stopped = true;
        options?.signal?.removeEventListener('abort', onAbort);
        if (reconnectTimer) clearTimeout(reconnectTimer);
        try { activeWs?.close(); } catch { /* noop */ }
        activeWs = null;
      },
    };
  },

  async sendMessage(
    channel: DecryptedChannel,
    message: OutboundChannelMessage,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ messageId?: string }> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) throw new Error('Slack Bot Token is required.');

    if (message.media && message.media.length > 0) {
      for (const item of message.media.slice(0, 3)) {
        if (item.bytes) {
          await uploadSlackFile(botToken, message.chatId, message.threadId, item.bytes, item.filename, fetchImpl).catch(() => {
            // fail-open: attachment upload is best-effort before text fallback.
          });
        }
      }
    }

    const chunks = chunkChannelText(message.text, 3900);
    if (chunks.length === 0) return {};
    let lastTs: string | undefined;

    for (let i = 0; i < chunks.length; i += 1) {
      const isLast = i === chunks.length - 1;
      const bodyPayload: Record<string, unknown> = {
        channel: message.chatId,
        text: chunks[i],
        ...(message.threadId ? { thread_ts: message.threadId } : {}),
        ...(isLast && (
          message.title
          || message.subtitle
          || message.footer
          || message.links?.length
          || message.brandPortals?.length
          || message.actions?.length
        )
          ? { blocks: buildSlackBlocks({ ...message, text: chunks[i]! }) }
          : {}),
      };
      const res = await fetchWithRetryAfter(fetchImpl, `${SLACK_API}/chat.postMessage`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => /* fail-open: fallback to status code on non-JSON response */ ({}))) as { ok?: boolean; error?: string; ts?: string };
      if (!res.ok || !data.ok) {
        throw new Error(
          data.error
            ? `Slack chat.postMessage error: ${data.error}`
            : `Slack chat.postMessage failed (${res.status})`,
        );
      }
      lastTs = data.ts;
    }
    return { messageId: lastTs };
  },

  async updateMessage(
    channel: DecryptedChannel,
    messageId: string,
    message: OutboundChannelMessage,
    fetchImpl: typeof fetch = fetch,
  ): Promise<void> {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken) return;
    if (message.media && message.media.length > 0) {
      for (const item of message.media.slice(0, 3)) {
        if (item.bytes) {
          await uploadSlackFile(botToken, message.chatId, message.threadId, item.bytes, item.filename, fetchImpl).catch(() => {
            // fail-open: attachment upload is best-effort before text fallback.
          });
        }
      }
    }
    const res = await fetchWithRetryAfter(fetchImpl, `${SLACK_API}/chat.update`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: message.chatId,
        ts: messageId,
        text: message.text.slice(0, 3900),
        blocks: buildSlackBlocks(message),
      }),
    });
    const data = (await res.json().catch(() => /* fail-open: fallback to status code on non-JSON response */ ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      throw new Error(
        data.error
          ? `Slack chat.update error: ${data.error}`
          : `Slack chat.update failed (${res.status})`,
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
    const name = emoji === 'working' ? 'eyes' : emoji === 'waiting' ? 'thinking_face' : emoji === 'done' ? 'white_check_mark' : 'warning';
    try {
      const res = await fetchImpl(`${SLACK_API}/reactions.add`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: target.chatId,
          timestamp: target.messageId,
          name,
        }),
      });
      const data = (await res.json().catch(() => /* fail-open: fallback to status code on non-JSON response */ ({}))) as { ok?: boolean; error?: string };
      return res.ok && (data.ok || data.error === 'already_reacted') ? { emoji: name } : null;
    } catch {
      // fail-open: reactions are non-critical UI hints.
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
    await fetchImpl(`${SLACK_API}/reactions.remove`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: target.chatId,
        timestamp: target.messageId,
        name: handle.emoji,
      }),
    }).catch(() => {
      // fail-open: reaction cleanup is best-effort.
    });
  },
};
