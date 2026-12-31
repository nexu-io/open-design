/**
 * Protocol-level Feishu / Lark WebSocket (PBBP2) & Open API simulator for cloud-native E2E testing.
 */

import {
  createCipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  decodePbbp2Frame,
  encodePbbp2Frame,
  getPbbp2Header,
  PBBP2_METHOD_CONTROL,
  PBBP2_METHOD_DATA,
  type Pbbp2Frame,
} from '../../src/channels/codecs/feishu-pbbp2.ts';
import {
  createRewritingFetch,
  handleWsUpgrade,
  readBodyText,
  sendJson,
  type BuiltSignedWebhook,
  type SimWsConnection,
  type WebhookSignatureMode,
} from './channel-simulator-ws.ts';

const FEISHU_OPEN_BASE = ['https://open', 'feishu', 'cn'].join('.');
const LARKSUITE_OPEN_BASE = ['https://open', 'larksuite', 'com'].join('.');

export interface FeishuAckRecord {
  seqId: string;
  eventId: string;
  frameType: string;
  sentAtMs: number;
  ackedAtMs: number;
  ackLatencyMs: number;
  within3s: boolean;
  ackPayload: unknown;
}

export interface FeishuRecordedApiCall {
  method: string;
  path: string;
  query: string;
  body: unknown;
  statusCode: number;
  timestamp: string;
}

export interface FeishuSimulator {
  readonly port: number;
  readonly httpBaseUrl: string;
  readonly wsUrl: string;
  readonly botOpenId: string;
  createRoutedFetch(): typeof fetch;
  waitForWsConnection(timeoutMs?: number): Promise<void>;
  pushMessageEvent(opts: {
    chatId: string;
    senderOpenId: string;
    text: string;
    chatType?: 'p2p' | 'group';
    mentionBot?: boolean;
    eventId?: string;
    messageId?: string;
    rootId?: string;
  }): { seqId: bigint; eventId: string; messageId: string };
  pushCardAction(opts: {
    chatId: string;
    operatorOpenId: string;
    kind: 'approve' | 'reject' | 'deploy';
    targetId?: string;
    eventId?: string;
    messageId?: string;
  }): { seqId: bigint; eventId: string };
  pushNonTextEvent(opts: {
    chatId: string;
    senderOpenId: string;
    messageType: 'image' | 'file';
    chatType?: 'p2p' | 'group';
    imageKey?: string;
    fileKey?: string;
    fileName?: string;
    eventId?: string;
    messageId?: string;
  }): { seqId: bigint; eventId: string; messageId: string };
  waitForAck(seqId: bigint, timeoutMs?: number): Promise<FeishuAckRecord>;
  getAcks(): FeishuAckRecord[];
  getControlPings(): number;
  getApiCalls(): FeishuRecordedApiCall[];
  injectCardError230099(count?: number, errCode?: number): void;
  injectRateLimit429(count?: number, retryAfterSec?: number): void;
  dropWsConnection(): void;
  reset(): void;
  close(): Promise<void>;
}

export function encryptFeishuPayload(encryptKey: string, plaintextJson: string): string {
  const key = createHash('sha256').update(encryptKey, 'utf8').digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(plaintextJson, 'utf8')), cipher.final()]);
  return Buffer.concat([iv, encrypted]).toString('base64');
}

export function buildFeishuSignedWebhook(opts: {
  encryptKey: string;
  payload: Record<string, unknown>;
  encrypt?: boolean;
  mode?: WebhookSignatureMode;
  timestampSec?: number;
  nonce?: string;
}): BuiltSignedWebhook {
  const mode = opts.mode ?? 'valid';
  const nowSec = Math.floor(Date.now() / 1000);
  const timestampSec = opts.timestampSec ?? (mode === 'expired_replay' ? nowSec - 600 : nowSec);
  const nonce = opts.nonce ?? randomBytes(8).toString('hex');
  const rawBody = opts.encrypt
    ? JSON.stringify({ encrypt: encryptFeishuPayload(opts.encryptKey, JSON.stringify(opts.payload)) })
    : JSON.stringify(opts.payload);

  const validSig = createHash('sha256')
    .update(`${timestampSec}${nonce}${opts.encryptKey}${rawBody}`, 'utf8')
    .digest('hex');
  const signature = mode === 'bad_signature'
    ? `${validSig.slice(0, -2)}${validSig.endsWith('00') ? 'ff' : '00'}`
    : validSig;

  return {
    rawBody,
    timestampSec,
    headers: {
      'content-type': 'application/json',
      'x-lark-request-timestamp': String(timestampSec),
      'x-lark-request-nonce': nonce,
      'x-lark-signature': signature,
    },
  };
}

export async function createFeishuSimulator(options?: {
  port?: number;
  botOpenId?: string;
  pingIntervalSec?: number;
}): Promise<FeishuSimulator> {
  const host = '127.0.0.1';
  const botOpenId = options?.botOpenId ?? 'ou_sim_feishu_bot';
  const pingIntervalSec = options?.pingIntervalSec ?? 15;

  const connections = new Set<SimWsConnection>();
  const connWaiters: Array<() => void> = [];
  const apiCalls: FeishuRecordedApiCall[] = [];
  const acks: FeishuAckRecord[] = [];
  const pendingSent = new Map<string, { eventId: string; frameType: string; sentAtMs: number }>();
  const ackWaiters = new Map<string, Array<(rec: FeishuAckRecord) => void>>();
  const uploadedFileTypes = new Map<string, string>();

  let seqCounter = 1n;
  let controlPings = 0;
  let cardErrorRemaining = 0;
  let cardErrorCode = 230099;
  let rateLimitRemaining = 0;
  let rateLimitRetryAfterSec = 1;
  let msgCounter = 1;

  const server = http.createServer((req, res) => {
    void (async () => {
      const parsed = new URL(req.url ?? '/', `http://${host}`);
      const method = (req.method ?? 'GET').toUpperCase();
      const rawBody = await readBodyText(req);
      let parsedBody: unknown = rawBody;
      try {
        parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : null;
      } catch (err) {
        // fail-open: keep rawBody for non-JSON requests such as multipart uploads
        void err;
      }

      const record = (statusCode: number) => {
        apiCalls.push({
          method,
          path: parsed.pathname,
          query: parsed.search,
          body: parsedBody,
          statusCode,
          timestamp: new Date().toISOString(),
        });
      };

      if (rateLimitRemaining > 0 && parsed.pathname.startsWith('/open-apis/im/')) {
        rateLimitRemaining -= 1;
        record(429);
        sendJson(
          res,
          429,
          { code: 99991400, msg: 'Rate limited by Feishu simulator' },
          { 'retry-after': String(rateLimitRetryAfterSec) },
        );
        return;
      }

      if (method === 'POST' && parsed.pathname === '/callback/ws/endpoint') {
        record(200);
        const addr = server.address() as AddressInfo;
        sendJson(res, 200, {
          code: 0,
          msg: 'ok',
          data: {
            URL: `ws://${host}:${addr.port}/ws/feishu?service_id=1`,
            ClientConfig: {
              PingInterval: pingIntervalSec,
              ReconnectInterval: 1,
            },
          },
        });
        return;
      }

      if (method === 'POST' && parsed.pathname === '/open-apis/auth/v3/tenant_access_token/internal') {
        record(200);
        sendJson(res, 200, {
          code: 0,
          msg: 'ok',
          tenant_access_token: ['t', 'sim', 'feishu', 'token'].join('-'),
          expire: 7200,
        });
        return;
      }

      if (method === 'GET' && parsed.pathname === '/open-apis/bot/v3/info') {
        record(200);
        sendJson(res, 200, {
          code: 0,
          msg: 'ok',
          bot: { app_name: 'Odi Feishu Sim Bot', open_id: botOpenId },
        });
        return;
      }

      const isSendOrReply =
        method === 'POST'
        && (parsed.pathname === '/open-apis/im/v1/messages'
          || /^\/open-apis\/im\/v1\/messages\/[^/]+\/reply$/.test(parsed.pathname));
      const isPatch = method === 'PATCH' && /^\/open-apis\/im\/v1\/messages\/[^/]+$/.test(parsed.pathname);

      if (isSendOrReply || isPatch) {
        const bodyRec = parsedBody && typeof parsedBody === 'object' ? (parsedBody as Record<string, unknown>) : {};
        const isInteractiveCard = isPatch || bodyRec.msg_type === 'interactive';
        if (isInteractiveCard && cardErrorRemaining > 0) {
          cardErrorRemaining -= 1;
          record(200);
          sendJson(res, 200, {
            code: cardErrorCode,
            msg: `Feishu card rejected (ErrCode ${cardErrorCode})`,
          });
          return;
        }
        if (
          isSendOrReply
          && (bodyRec.msg_type === 'file' || bodyRec.msg_type === 'media' || bodyRec.msg_type === 'audio')
          && typeof bodyRec.content === 'string'
        ) {
          try {
            const parsedContent = JSON.parse(bodyRec.content) as { file_key?: string };
            const uploadedType = parsedContent.file_key ? uploadedFileTypes.get(parsedContent.file_key) : undefined;
            if (uploadedType) {
              const expectedMsgType = uploadedType === 'mp4' ? 'media' : uploadedType === 'opus' ? 'audio' : 'file';
              if (bodyRec.msg_type !== expectedMsgType) {
                record(400);
                sendJson(res, 400, {
                  code: 230055,
                  msg: 'The type of file upload does not match the type of message being sent.',
                });
                return;
              }
            }
          } catch {
            // fail-open: malformed content falls through to normal simulator handling
          }
        }
        const messageId = `om_sim_${msgCounter++}`;
        record(200);
        sendJson(res, 200, {
          code: 0,
          msg: 'ok',
          data: { message_id: messageId },
        });
        return;
      }

      if (method === 'POST' && parsed.pathname === '/open-apis/im/v1/images') {
        record(200);
        sendJson(res, 200, { code: 0, data: { image_key: `img_sim_${msgCounter++}` } });
        return;
      }

      if (method === 'POST' && parsed.pathname === '/open-apis/im/v1/files') {
        const fileKey = `file_sim_${msgCounter++}`;
        const fileTypeMatch = /name="file_type"\r?\n\r?\n([a-z0-9_]+)/i.exec(rawBody);
        if (fileTypeMatch?.[1]) {
          uploadedFileTypes.set(fileKey, fileTypeMatch[1].toLowerCase());
        }
        record(200);
        sendJson(res, 200, { code: 0, data: { file_key: fileKey } });
        return;
      }

      if (/^\/open-apis\/im\/v1\/messages\/[^/]+\/reactions/.test(parsed.pathname)) {
        record(200);
        sendJson(res, 200, { code: 0, data: { reaction_id: `react_sim_${msgCounter++}` } });
        return;
      }

      record(404);
      sendJson(res, 404, { code: 404, msg: `Unknown Feishu mock path: ${parsed.pathname}` });
    })();
  });

  server.on('upgrade', (req, socket, head) => {
    handleWsUpgrade(req, socket as Socket, head, (conn) => {
      connections.add(conn);
      conn.onClose(() => connections.delete(conn));
      conn.onMessage((msg) => {
        if (!(msg instanceof Uint8Array)) return;
        let frame: Pbbp2Frame;
        try {
          frame = decodePbbp2Frame(msg);
        } catch (err) {
          // fail-open: ignore malformed binary frames in simulator
          void err;
          return;
        }
        if (frame.method === PBBP2_METHOD_CONTROL) {
          const ctrlType = getPbbp2Header(frame, 'type');
          if (ctrlType === 'ping') {
            controlPings += 1;
            const pong = encodePbbp2Frame({
              seqId: frame.seqId,
              logId: frame.logId,
              service: frame.service,
              method: PBBP2_METHOD_CONTROL,
              headers: [{ key: 'type', value: 'pong' }],
            });
            conn.sendBinary(pong);
          }
          return;
        }
        if (frame.method === PBBP2_METHOD_DATA) {
          const seqKey = frame.seqId.toString();
          const sent = pendingSent.get(seqKey);
          const now = Date.now();
          let ackPayload: unknown = null;
          if (frame.payload) {
            try {
              ackPayload = JSON.parse(Buffer.from(frame.payload).toString('utf8'));
            } catch (err) {
              // fail-open: preserve raw string payload when ACK payload is not JSON
              void err;
              ackPayload = Buffer.from(frame.payload).toString('utf8');
            }
          }
          const rec: FeishuAckRecord = {
            seqId: seqKey,
            eventId: sent?.eventId ?? '',
            frameType: sent?.frameType ?? (getPbbp2Header(frame, 'type') ?? 'event'),
            sentAtMs: sent?.sentAtMs ?? now,
            ackedAtMs: now,
            ackLatencyMs: sent ? Math.max(0, now - sent.sentAtMs) : 0,
            within3s: sent ? now - sent.sentAtMs <= 3000 : true,
            ackPayload,
          };
          acks.push(rec);
          const waiters = ackWaiters.get(seqKey);
          if (waiters) {
            ackWaiters.delete(seqKey);
            for (const w of waiters) w(rec);
          }
        }
      });

      while (connWaiters.length > 0) {
        connWaiters.shift()!();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options?.port ?? 0, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const port = (server.address() as AddressInfo).port;
  const httpBaseUrl = `http://${host}:${port}`;
  const wsUrl = `ws://${host}:${port}/ws/feishu?service_id=1`;

  const pushPbbp2Data = (frameType: 'event' | 'card', eventId: string, payload: Record<string, unknown>): bigint => {
    const conn = Array.from(connections).find((c) => c.isOpen);
    if (!conn) throw new Error('No active Feishu simulator WebSocket client connected');
    const seqId = seqCounter++;
    const sentAtMs = Date.now();
    pendingSent.set(seqId.toString(), { eventId, frameType, sentAtMs });
    const bytes = encodePbbp2Frame({
      seqId,
      logId: seqId,
      service: 1,
      method: PBBP2_METHOD_DATA,
      headers: [
        { key: 'type', value: frameType },
        { key: 'message_id', value: eventId },
      ],
      payloadEncoding: 'utf8',
      payloadType: 'application/json',
      payload: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
    conn.sendBinary(bytes);
    return seqId;
  };

  return {
    port,
    httpBaseUrl,
    wsUrl,
    botOpenId,
    createRoutedFetch() {
      return createRewritingFetch([
        { from: FEISHU_OPEN_BASE, to: httpBaseUrl },
        { from: LARKSUITE_OPEN_BASE, to: httpBaseUrl },
      ]);
    },
    waitForWsConnection(timeoutMs = 5000) {
      if (Array.from(connections).some((c) => c.isOpen)) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for Feishu WS client')), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        connWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    pushMessageEvent(opts) {
      const eventId = opts.eventId ?? `evt_feishu_${randomUUID().slice(0, 8)}`;
      const messageId = opts.messageId ?? `om_in_${randomUUID().slice(0, 8)}`;
      const chatType = opts.chatType ?? 'p2p';
      const mentions = opts.mentionBot
        ? [{ key: '@_user_1', name: 'Odi', id: { open_id: botOpenId } }]
        : [];
      const contentText = opts.mentionBot ? `@_user_1 ${opts.text}` : opts.text;
      const payload = {
        schema: '2.0',
        header: {
          event_id: eventId,
          event_type: 'im.message.receive_v1',
          tenant_key: 'tenant_sim_feishu',
        },
        event: {
          sender: {
            sender_type: 'user',
            sender_id: { open_id: opts.senderOpenId },
          },
          message: {
            message_id: messageId,
            chat_id: opts.chatId,
            chat_type: chatType,
            message_type: 'text',
            content: JSON.stringify({ text: contentText }),
            ...(opts.rootId ? { root_id: opts.rootId } : {}),
            ...(mentions.length > 0 ? { mentions } : {}),
          },
        },
      };
      const seqId = pushPbbp2Data('event', eventId, payload);
      return { seqId, eventId, messageId };
    },
    pushCardAction(opts) {
      const eventId = opts.eventId ?? `evt_card_${randomUUID().slice(0, 8)}`;
      const messageId = opts.messageId ?? `om_card_${randomUUID().slice(0, 8)}`;
      const payload = {
        schema: '2.0',
        header: {
          event_id: eventId,
          event_type: 'card.action.trigger',
          tenant_key: 'tenant_sim_feishu',
        },
        event: {
          operator: { open_id: opts.operatorOpenId },
          context: { open_chat_id: opts.chatId, open_message_id: messageId },
          action: {
            value: {
              kind: opts.kind,
              ...(opts.targetId ? { targetId: opts.targetId } : {}),
              chatId: opts.chatId,
            },
          },
        },
      };
      const seqId = pushPbbp2Data('card', eventId, payload);
      return { seqId, eventId };
    },
    pushNonTextEvent(opts) {
      const eventId = opts.eventId ?? `evt_nontext_${randomUUID().slice(0, 8)}`;
      const messageId = opts.messageId ?? `om_nt_${randomUUID().slice(0, 8)}`;
      const content = opts.messageType === 'image'
        ? JSON.stringify({ image_key: opts.imageKey ?? 'img_v3_sim_001' })
        : JSON.stringify({
            file_key: opts.fileKey ?? 'file_v3_sim_001',
            file_name: opts.fileName ?? 'spec.pdf',
          });
      const payload = {
        schema: '2.0',
        header: {
          event_id: eventId,
          event_type: 'im.message.receive_v1',
          tenant_key: 'tenant_sim_feishu',
        },
        event: {
          sender: {
            sender_type: 'user',
            sender_id: { open_id: opts.senderOpenId },
          },
          message: {
            message_id: messageId,
            chat_id: opts.chatId,
            chat_type: opts.chatType ?? 'p2p',
            message_type: opts.messageType,
            content,
          },
        },
      };
      const seqId = pushPbbp2Data('event', eventId, payload);
      return { seqId, eventId, messageId };
    },
    waitForAck(seqId: bigint, timeoutMs = 3000) {
      const key = seqId.toString();
      const existing = acks.find((a) => a.seqId === key);
      if (existing) return Promise.resolve(existing);
      return new Promise<FeishuAckRecord>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for Feishu pbbp2 ACK for seqId=${key}`));
        }, timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        const list = ackWaiters.get(key) ?? [];
        list.push((rec) => {
          clearTimeout(timer);
          resolve(rec);
        });
        ackWaiters.set(key, list);
      });
    },
    getAcks: () => acks.map((a) => ({ ...a })),
    getControlPings: () => controlPings,
    getApiCalls: () => apiCalls.map((c) => ({ ...c })),
    injectCardError230099(count = 1, errCode = 230099) {
      cardErrorRemaining = count;
      cardErrorCode = errCode;
    },
    injectRateLimit429(count = 1, retryAfterSec = 1) {
      rateLimitRemaining = count;
      rateLimitRetryAfterSec = retryAfterSec;
    },
    dropWsConnection() {
      for (const conn of Array.from(connections)) conn.terminate();
    },
    reset() {
      apiCalls.length = 0;
      acks.length = 0;
      pendingSent.clear();
      uploadedFileTypes.clear();
      controlPings = 0;
      cardErrorRemaining = 0;
      rateLimitRemaining = 0;
    },
    async close() {
      for (const conn of Array.from(connections)) conn.terminate();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
