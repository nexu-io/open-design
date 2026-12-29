/**
 * Protocol-level Discord Gateway v10 WebSocket & REST simulator for E2E tests.
 */

import {
  generateKeyPairSync,
  randomUUID,
  sign as cryptoSign,
  type KeyObject,
} from 'node:crypto';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  createRewritingFetch,
  handleWsUpgrade,
  readBodyText,
  sendJson,
  type BuiltSignedWebhook,
  type SimWsConnection,
  type WebhookSignatureMode,
} from './channel-simulator-ws.ts';

const apiV10 = (sub: string) => ['', 'api', 'v10', sub].join('/');

export interface DiscordEd25519Keypair {
  publicKeyHex: string;
  privateKey: KeyObject;
}

export function generateDiscordEd25519Keypair(): DiscordEd25519Keypair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  // Ed25519 SPKI DER prefix is 12 bytes (`302a300506032b6570032100`), followed by 32-byte raw public key.
  const rawPub = spkiDer.subarray(spkiDer.length - 32);
  return {
    publicKeyHex: rawPub.toString('hex'),
    privateKey,
  };
}

export function buildDiscordSignedWebhook(opts: {
  keypair: DiscordEd25519Keypair;
  payload: Record<string, unknown>;
  mode?: WebhookSignatureMode;
  timestampSec?: number;
}): BuiltSignedWebhook & { publicKeyHex: string } {
  const mode = opts.mode ?? 'valid';
  const nowSec = Math.floor(Date.now() / 1000);
  const timestampSec = opts.timestampSec ?? (mode === 'expired_replay' ? nowSec - 600 : nowSec);
  const rawBody = JSON.stringify(opts.payload);
  const msg = Buffer.concat([Buffer.from(String(timestampSec), 'utf8'), Buffer.from(rawBody, 'utf8')]);
  const validSigHex = cryptoSign(null, msg, opts.keypair.privateKey).toString('hex');
  const signatureHex = mode === 'bad_signature'
    ? `${validSigHex.slice(0, -2)}${validSigHex.endsWith('00') ? 'ff' : '00'}`
    : validSigHex;

  return {
    rawBody,
    timestampSec,
    publicKeyHex: opts.keypair.publicKeyHex,
    headers: {
      'content-type': 'application/json',
      'x-signature-ed25519': signatureHex,
      'x-signature-timestamp': String(timestampSec),
    },
  };
}

export interface DiscordRecordedRestCall {
  method: string;
  path: string;
  body: unknown;
  statusCode: number;
  timestamp: string;
}

export interface DiscordSimulator {
  readonly port: number;
  readonly httpBaseUrl: string;
  readonly wsUrl: string;
  readonly botUserId: string;
  readonly keypair: DiscordEd25519Keypair;
  createRoutedFetch(): typeof fetch;
  waitForIdentify(timeoutMs?: number): Promise<Record<string, unknown>>;
  pushMessageCreate(opts: {
    channelId: string;
    authorId: string;
    authorUsername?: string;
    content: string;
    guildId?: string;
    mentionBot?: boolean;
    authorIsBot?: boolean;
    messageId?: string;
    attachments?: Array<{ filename: string; content_type: string; url: string }>;
  }): { seq: number; messageId: string };
  pushInteractionCreate(opts: {
    channelId: string;
    userId: string;
    username?: string;
    guildId?: string;
    type: 2 | 3;
    commandName?: string;
    customId?: string;
    interactionId?: string;
    token?: string;
  }): { seq: number; interactionId: string };
  requestReconnect(): void;
  dropWsConnection(): void;
  getHeartbeats(): number;
  getIdentifies(): Array<Record<string, unknown>>;
  getRestCalls(): DiscordRecordedRestCall[];
  injectRateLimit429(count?: number, retryAfterSec?: number): void;
  reset(): void;
  close(): Promise<void>;
}

export async function createDiscordSimulator(options?: {
  port?: number;
  botUserId?: string;
  heartbeatIntervalMs?: number;
}): Promise<DiscordSimulator> {
  const host = '127.0.0.1';
  const botUserId = options?.botUserId ?? '100000000000000001';
  const heartbeatIntervalMs = options?.heartbeatIntervalMs ?? 10_000;
  const keypair = generateDiscordEd25519Keypair();

  const connections = new Set<SimWsConnection>();
  const identifies: Array<Record<string, unknown>> = [];
  const identifyWaiters: Array<(d: Record<string, unknown>) => void> = [];
  const restCalls: DiscordRecordedRestCall[] = [];

  let heartbeats = 0;
  let seq = 1;
  let msgCounter = 1;
  let rateLimitRemaining = 0;
  let rateLimitRetryAfterSec = 1;

  const server = http.createServer((req, res) => {
    void (async () => {
      const parsed = new URL(req.url ?? '/', `http://${host}`);
      const method = (req.method ?? 'GET').toUpperCase();
      const rawBody = await readBodyText(req);
      let parsedBody: unknown = rawBody;
      try {
        parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : null;
      } catch (err) {
        // fail-open: preserve rawBody for multipart uploads
        void err;
      }

      const record = (statusCode: number) => {
        restCalls.push({
          method,
          path: parsed.pathname,
          body: parsedBody,
          statusCode,
          timestamp: new Date().toISOString(),
        });
      };

      if (
        rateLimitRemaining > 0
        && (parsed.pathname.includes('/messages') || parsed.pathname.includes('/interactions/'))
      ) {
        rateLimitRemaining -= 1;
        record(429);
        sendJson(
          res,
          429,
          { message: 'You are being rate limited.', retry_after: rateLimitRetryAfterSec, global: false },
          { 'retry-after': String(rateLimitRetryAfterSec) },
        );
        return;
      }

      if (method === 'GET' && parsed.pathname === apiV10('users/@me')) {
        record(200);
        sendJson(res, 200, { id: botUserId, username: 'OdiTestBot', global_name: 'Odi Test Bot' });
        return;
      }

      if (method === 'GET' && parsed.pathname === apiV10('gateway/bot')) {
        record(200);
        const addr = server.address() as AddressInfo;
        sendJson(res, 200, { url: `ws://${host}:${addr.port}/gateway`, shards: 1 });
        return;
      }

      if (method === 'POST' && /^\/api\/v10\/channels\/[^/]+\/messages$/.test(parsed.pathname)) {
        const id = `90000000000000${msgCounter++}`;
        record(200);
        sendJson(res, 200, { id });
        return;
      }

      if (method === 'PATCH' && /^\/api\/v10\/channels\/[^/]+\/messages\/[^/]+$/.test(parsed.pathname)) {
        const parts = parsed.pathname.split('/');
        record(200);
        sendJson(res, 200, { id: parts[parts.length - 1] });
        return;
      }

      if (method === 'POST' && /^\/api\/v10\/interactions\/[^/]+\/[^/]+\/callback$/.test(parsed.pathname)) {
        record(204);
        res.writeHead(204);
        res.end();
        return;
      }

      if (method === 'PATCH' && /^\/api\/v10\/webhooks\/[^/]+\/[^/]+\/messages\/@original$/.test(parsed.pathname)) {
        const id = `91000000000000${msgCounter++}`;
        record(200);
        sendJson(res, 200, { id });
        return;
      }

      if (
        (method === 'POST' && /^\/api\/v10\/channels\/[^/]+\/typing$/.test(parsed.pathname))
        || ((method === 'PUT' || method === 'DELETE') && parsed.pathname.includes('/reactions/'))
      ) {
        record(204);
        res.writeHead(204);
        res.end();
        return;
      }

      record(404);
      sendJson(res, 404, { message: `Unknown Discord mock path: ${parsed.pathname}` });
    })();
  });

  server.on('upgrade', (req, socket, head) => {
    handleWsUpgrade(req, socket as Socket, head, (conn) => {
      connections.add(conn);
      conn.onClose(() => connections.delete(conn));

      conn.sendText(JSON.stringify({ op: 10, d: { heartbeat_interval: heartbeatIntervalMs } }));

      conn.onMessage((msg) => {
        if (typeof msg !== 'string') return;
        let payload: { op?: number; d?: Record<string, unknown> };
        try {
          payload = JSON.parse(msg) as typeof payload;
        } catch (err) {
          // fail-open: ignore non-JSON WS text payloads
          void err;
          return;
        }

        if (payload.op === 1) {
          heartbeats += 1;
          conn.sendText(JSON.stringify({ op: 11 }));
        } else if (payload.op === 2) {
          const identifyData = payload.d ?? {};
          identifies.push(identifyData);
          const addr = server.address() as AddressInfo;
          conn.sendText(
            JSON.stringify({
              op: 0,
              s: seq++,
              t: 'READY',
              d: {
                v: 10,
                user: { id: botUserId, username: 'OdiTestBot', global_name: 'Odi Test Bot' },
                session_id: `sim_session_${randomUUID().slice(0, 8)}`,
                resume_gateway_url: `ws://${host}:${addr.port}/gateway`,
              },
            }),
          );
          while (identifyWaiters.length > 0) {
            identifyWaiters.shift()!(identifyData);
          }
        } else if (payload.op === 6) {
          conn.sendText(JSON.stringify({ op: 0, s: seq++, t: 'RESUMED', d: {} }));
        }
      });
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
  const wsUrl = `ws://${host}:${port}/gateway`;

  const activeConn = (): SimWsConnection => {
    const conn = Array.from(connections).find((c) => c.isOpen);
    if (!conn) throw new Error('No active Discord Gateway WebSocket client connected');
    return conn;
  };

  return {
    port,
    httpBaseUrl,
    wsUrl,
    botUserId,
    keypair,
    createRoutedFetch() {
      return createRewritingFetch([{ from: 'https://discord.com', to: httpBaseUrl }]);
    },
    waitForIdentify(timeoutMs = 5000) {
      if (identifies.length > 0) return Promise.resolve(identifies[identifies.length - 1]!);
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for Discord IDENTIFY')), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        identifyWaiters.push((d) => {
          clearTimeout(timer);
          resolve(d);
        });
      });
    },
    pushMessageCreate(opts) {
      const conn = activeConn();
      const currentSeq = seq++;
      const messageId = opts.messageId ?? `80000000000000${msgCounter++}`;
      const content = opts.mentionBot ? `<@${botUserId}> ${opts.content}` : opts.content;
      conn.sendText(
        JSON.stringify({
          op: 0,
          s: currentSeq,
          t: 'MESSAGE_CREATE',
          d: {
            id: messageId,
            channel_id: opts.channelId,
            ...(opts.guildId ? { guild_id: opts.guildId } : {}),
            author: {
              id: opts.authorId,
              username: opts.authorUsername ?? 'discord_user',
              bot: opts.authorIsBot ?? false,
            },
            content,
            mentions: opts.mentionBot ? [{ id: botUserId, username: 'OdiTestBot' }] : [],
            attachments: opts.attachments ?? [],
          },
        }),
      );
      return { seq: currentSeq, messageId };
    },
    pushInteractionCreate(opts) {
      const openConns = Array.from(connections).filter((c) => c.isOpen);
      if (openConns.length === 0) {
        throw new Error('No active Discord Gateway WebSocket client connected');
      }
      const currentSeq = seq++;
      const interactionId = opts.interactionId ?? `70000000000000${msgCounter++}`;
      const frame = JSON.stringify({
        op: 0,
        s: currentSeq,
        t: 'INTERACTION_CREATE',
        d: {
          id: interactionId,
          application_id: botUserId,
          type: opts.type,
          token: opts.token ?? `sim_int_token_${msgCounter++}`,
          channel_id: opts.channelId,
          ...(opts.guildId ? { guild_id: opts.guildId } : {}),
          user: { id: opts.userId, username: opts.username ?? 'discord_user' },
          data: opts.type === 2
            ? { name: opts.commandName ?? 'odi', options: [] }
            : { custom_id: opts.customId ?? 'approve:act_1', component_type: 2 },
        },
      });
      for (const conn of openConns) {
        conn.sendText(frame);
      }
      return { seq: currentSeq, interactionId };
    },
    requestReconnect() {
      const conn = activeConn();
      conn.sendText(JSON.stringify({ op: 7, d: null }));
    },
    dropWsConnection() {
      for (const conn of Array.from(connections)) conn.terminate();
    },
    getHeartbeats: () => heartbeats,
    getIdentifies: () => identifies.map((i) => ({ ...i })),
    getRestCalls: () => restCalls.map((c) => ({ ...c })),
    injectRateLimit429(count = 1, retryAfterSec = 1) {
      rateLimitRemaining = count;
      rateLimitRetryAfterSec = retryAfterSec;
    },
    reset() {
      identifies.length = 0;
      restCalls.length = 0;
      heartbeats = 0;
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
