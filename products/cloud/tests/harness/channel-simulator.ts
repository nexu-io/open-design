/**
 * Protocol-level tri-platform Channel Simulators (Feishu / Discord / Slack) for cloud-native E2E testing.
 */

import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  createRewritingFetch,
  handleWsUpgrade,
  nodeHttpFetch,
  readBodyText,
  sendJson,
  type BuiltSignedWebhook,
  type SimWsConnection,
  type WebhookSignatureMode,
} from './channel-simulator-ws.ts';

export {
  nodeHttpFetch,
  type BuiltSignedWebhook,
  type WebhookSignatureMode,
};
export * from './channel-simulator-feishu.ts';
export * from './channel-simulator-discord.ts';

const slackApiPath = (methodName: string) => ['', 'api', methodName].join('/');

export function buildSlackSignedWebhook(opts: {
  signingSecret: string;
  payload: Record<string, unknown>;
  mode?: WebhookSignatureMode;
  timestampSec?: number;
}): BuiltSignedWebhook {
  const mode = opts.mode ?? 'valid';
  const nowSec = Math.floor(Date.now() / 1000);
  const timestampSec = opts.timestampSec ?? (mode === 'expired_replay' ? nowSec - 600 : nowSec);
  const rawBody = JSON.stringify(opts.payload);
  const base = `v0:${timestampSec}:${rawBody}`;
  const validSig = `v0=${createHmac('sha256', opts.signingSecret).update(base, 'utf8').digest('hex')}`;
  const signature = mode === 'bad_signature'
    ? `${validSig.slice(0, -2)}${validSig.endsWith('00') ? 'ff' : '00'}`
    : validSig;

  return {
    rawBody,
    timestampSec,
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': String(timestampSec),
      'x-slack-signature': signature,
    },
  };
}

export interface SlackEnvelopeAckRecord {
  envelopeId: string;
  type: string;
  sentAtMs: number;
  ackedAtMs: number;
  ackLatencyMs: number;
  payload: Record<string, unknown>;
}

export interface SlackRecordedApiCall {
  method: string;
  path: string;
  body: unknown;
  statusCode: number;
  timestamp: string;
}

export interface SlackSimulator {
  readonly port: number;
  readonly httpBaseUrl: string;
  readonly wsUrl: string;
  readonly botUserId: string;
  readonly teamId: string;
  createRoutedFetch(): typeof fetch;
  waitForWsConnection(minConnections?: number, timeoutMs?: number): Promise<void>;
  pushAppMention(opts: {
    channel: string;
    user: string;
    text: string;
    ts?: string;
    threadTs?: string;
    eventId?: string;
    envelopeId?: string;
  }): { envelopeId: string; eventId: string; ts: string };
  pushDirectMessage(opts: {
    channel: string;
    user: string;
    text: string;
    ts?: string;
    eventId?: string;
    envelopeId?: string;
  }): { envelopeId: string; eventId: string; ts: string };
  pushInteractive(opts: {
    channel: string;
    user: string;
    kind: 'approve' | 'reject' | 'deploy';
    targetId?: string;
    messageTs?: string;
    threadTs?: string;
    envelopeId?: string;
  }): { envelopeId: string };
  pushDisconnect(reason?: string): void;
  waitForEnvelopeAck(envelopeId: string, timeoutMs?: number): Promise<SlackEnvelopeAckRecord>;
  getEnvelopeAcks(): SlackEnvelopeAckRecord[];
  getConnectionsOpenCount(): number;
  getApiCalls(): SlackRecordedApiCall[];
  injectRateLimit429(count?: number, retryAfterSec?: number): void;
  reset(): void;
  close(): Promise<void>;
}

export async function createSlackSimulator(options?: {
  port?: number;
  botUserId?: string;
  teamId?: string;
}): Promise<SlackSimulator> {
  const host = '127.0.0.1';
  const botUserId = options?.botUserId ?? 'U01SIMBOT';
  const teamId = options?.teamId ?? 'T01SIMTEAM';

  const connections = new Set<SimWsConnection>();
  let totalConnectionsCount = 0;
  const connWaiters: Array<{ minCount: number; resolve: () => void }> = [];
  const apiCalls: SlackRecordedApiCall[] = [];
  const acks: SlackEnvelopeAckRecord[] = [];
  const pendingEnvelopes = new Map<string, { type: string; sentAtMs: number }>();
  const ackWaiters = new Map<string, Array<(rec: SlackEnvelopeAckRecord) => void>>();

  let connectionsOpenCount = 0;
  let rateLimitRemaining = 0;
  let rateLimitRetryAfterSec = 1;
  let tsCounter = 1;

  const nextSlackTs = () => `${Math.floor(Date.now() / 1000)}.${String(tsCounter++).padStart(6, '0')}`;

  const server = http.createServer((req, res) => {
    void (async () => {
      const parsed = new URL(req.url ?? '/', `http://${host}`);
      const method = (req.method ?? 'POST').toUpperCase();
      const rawBody = await readBodyText(req);
      let parsedBody: unknown = rawBody;
      try {
        parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : null;
      } catch (err) {
        // fail-open: preserve rawBody for urlencoded or binary upload bodies
        void err;
      }

      const record = (statusCode: number) => {
        apiCalls.push({
          method,
          path: parsed.pathname,
          body: parsedBody,
          statusCode,
          timestamp: new Date().toISOString(),
        });
      };

      if (
        rateLimitRemaining > 0
        && (parsed.pathname === slackApiPath('chat.postMessage') || parsed.pathname === slackApiPath('chat.update'))
      ) {
        rateLimitRemaining -= 1;
        record(429);
        sendJson(
          res,
          429,
          { ok: false, error: 'ratelimited' },
          { 'retry-after': String(rateLimitRetryAfterSec) },
        );
        return;
      }

      if (method === 'POST' && parsed.pathname === slackApiPath('auth.test')) {
        record(200);
        sendJson(res, 200, {
          ok: true,
          user_id: botUserId,
          user: 'odi_sim_bot',
          team: 'Sim Workspace',
          team_id: teamId,
        });
        return;
      }

      if (method === 'POST' && parsed.pathname === slackApiPath('apps.connections.open')) {
        connectionsOpenCount += 1;
        record(200);
        const addr = server.address() as AddressInfo;
        sendJson(res, 200, {
          ok: true,
          url: `ws://${host}:${addr.port}/socket-mode?ticket=${connectionsOpenCount}`,
        });
        return;
      }

      if (method === 'POST' && parsed.pathname === slackApiPath('chat.postMessage')) {
        const bodyObj = parsedBody && typeof parsedBody === 'object' ? (parsedBody as Record<string, unknown>) : {};
        record(200);
        sendJson(res, 200, {
          ok: true,
          channel: bodyObj.channel ?? 'C_SIM',
          ts: nextSlackTs(),
        });
        return;
      }

      if (method === 'POST' && parsed.pathname === slackApiPath('chat.update')) {
        const bodyObj = parsedBody && typeof parsedBody === 'object' ? (parsedBody as Record<string, unknown>) : {};
        record(200);
        sendJson(res, 200, {
          ok: true,
          channel: bodyObj.channel ?? 'C_SIM',
          ts: bodyObj.ts ?? nextSlackTs(),
        });
        return;
      }

      if (
        method === 'POST'
        && (parsed.pathname === slackApiPath('reactions.add') || parsed.pathname === slackApiPath('reactions.remove'))
      ) {
        record(200);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && parsed.pathname === slackApiPath('files.getUploadURLExternal')) {
        const addr = server.address() as AddressInfo;
        record(200);
        sendJson(res, 200, {
          ok: true,
          upload_url: `http://${host}:${addr.port}/upload-sink`,
          file_id: `F_SIM_${tsCounter++}`,
        });
        return;
      }

      if (
        method === 'POST'
        && (parsed.pathname === slackApiPath('files.completeUploadExternal') || parsed.pathname === '/upload-sink')
      ) {
        record(200);
        sendJson(res, 200, { ok: true });
        return;
      }

      record(404);
      sendJson(res, 404, { ok: false, error: `unknown_path:${parsed.pathname}` });
    })();
  });

  server.on('upgrade', (req, socket, head) => {
    handleWsUpgrade(req, socket as Socket, head, (conn) => {
      connections.add(conn);
      totalConnectionsCount += 1;
      conn.onClose(() => connections.delete(conn));

      conn.sendText(
        JSON.stringify({
          type: 'hello',
          num_connections: connections.size,
          debug_info: { host: 'sim-slack', build_number: 1 },
          connection_info: { app_id: 'A_SIM_APP' },
        }),
      );

      conn.onMessage((msg) => {
        if (typeof msg !== 'string') return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(msg) as Record<string, unknown>;
        } catch (err) {
          // fail-open: ignore non-JSON WS text payloads
          void err;
          return;
        }
        const envId = typeof parsed.envelope_id === 'string' ? parsed.envelope_id : '';
        if (!envId) return;
        const sent = pendingEnvelopes.get(envId);
        const now = Date.now();
        const rec: SlackEnvelopeAckRecord = {
          envelopeId: envId,
          type: sent?.type ?? 'unknown',
          sentAtMs: sent?.sentAtMs ?? now,
          ackedAtMs: now,
          ackLatencyMs: sent ? Math.max(0, now - sent.sentAtMs) : 0,
          payload: parsed,
        };
        acks.push(rec);
        const waiters = ackWaiters.get(envId);
        if (waiters) {
          ackWaiters.delete(envId);
          for (const w of waiters) w(rec);
        }
      });

      for (let i = connWaiters.length - 1; i >= 0; i -= 1) {
        if (totalConnectionsCount >= connWaiters[i]!.minCount) {
          const waiter = connWaiters.splice(i, 1)[0]!;
          waiter.resolve();
        }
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
  const wsUrl = `ws://${host}:${port}/socket-mode`;

  const activeConn = (): SimWsConnection => {
    const conn = Array.from(connections).find((c) => c.isOpen);
    if (!conn) throw new Error('No active Slack Socket Mode WebSocket client connected');
    return conn;
  };

  const sendEnvelope = (type: string, envelopeId: string, payload: Record<string, unknown>) => {
    const conn = activeConn();
    pendingEnvelopes.set(envelopeId, { type, sentAtMs: Date.now() });
    conn.sendText(
      JSON.stringify({
        envelope_id: envelopeId,
        type,
        accepts_response_payload: type === 'interactive',
        payload,
      }),
    );
  };

  return {
    port,
    httpBaseUrl,
    wsUrl,
    botUserId,
    teamId,
    createRoutedFetch() {
      return createRewritingFetch([{ from: 'https://slack.com', to: httpBaseUrl }]);
    },
    waitForWsConnection(minConnections = 1, timeoutMs = 5000) {
      if (totalConnectionsCount >= minConnections && Array.from(connections).some((c) => c.isOpen)) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timed out waiting for Slack WS connection #${minConnections}`)),
          timeoutMs,
        );
        if (typeof timer.unref === 'function') timer.unref();
        connWaiters.push({
          minCount: minConnections,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        });
      });
    },
    pushAppMention(opts) {
      const envelopeId = opts.envelopeId ?? `env_mention_${randomUUID().slice(0, 8)}`;
      const eventId = opts.eventId ?? `Ev_${randomUUID().slice(0, 8)}`;
      const ts = opts.ts ?? nextSlackTs();
      sendEnvelope('events_api', envelopeId, {
        team_id: teamId,
        event_id: eventId,
        event: {
          type: 'app_mention',
          user: opts.user,
          text: `<@${botUserId}> ${opts.text}`,
          channel: opts.channel,
          channel_type: 'channel',
          ts,
          ...(opts.threadTs ? { thread_ts: opts.threadTs } : {}),
        },
      });
      return { envelopeId, eventId, ts };
    },
    pushDirectMessage(opts) {
      const envelopeId = opts.envelopeId ?? `env_dm_${randomUUID().slice(0, 8)}`;
      const eventId = opts.eventId ?? `Ev_${randomUUID().slice(0, 8)}`;
      const ts = opts.ts ?? nextSlackTs();
      sendEnvelope('events_api', envelopeId, {
        team_id: teamId,
        event_id: eventId,
        event: {
          type: 'message',
          channel_type: 'im',
          user: opts.user,
          text: opts.text,
          channel: opts.channel,
          ts,
        },
      });
      return { envelopeId, eventId, ts };
    },
    pushInteractive(opts) {
      const envelopeId = opts.envelopeId ?? `env_int_${randomUUID().slice(0, 8)}`;
      sendEnvelope('interactive', envelopeId, {
        type: 'block_actions',
        team: { id: teamId },
        user: { id: opts.user, username: opts.user },
        channel: { id: opts.channel },
        message: {
          ts: opts.messageTs ?? nextSlackTs(),
          ...(opts.threadTs ? { thread_ts: opts.threadTs } : {}),
        },
        actions: [
          {
            action_id: `om_${opts.kind}_${opts.targetId ?? '1'}`,
            value: JSON.stringify({ kind: opts.kind, targetId: opts.targetId }),
          },
        ],
      });
      return { envelopeId };
    },
    pushDisconnect(reason = 'refresh_requested') {
      const conn = activeConn();
      conn.sendText(JSON.stringify({ type: 'disconnect', reason, debug_info: { host: 'sim-slack' } }));
    },
    waitForEnvelopeAck(envelopeId: string, timeoutMs = 3000) {
      const existing = acks.find((a) => a.envelopeId === envelopeId);
      if (existing) return Promise.resolve(existing);
      return new Promise<SlackEnvelopeAckRecord>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timed out waiting for Slack envelope ACK ${envelopeId}`)),
          timeoutMs,
        );
        if (typeof timer.unref === 'function') timer.unref();
        const list = ackWaiters.get(envelopeId) ?? [];
        list.push((rec) => {
          clearTimeout(timer);
          resolve(rec);
        });
        ackWaiters.set(envelopeId, list);
      });
    },
    getEnvelopeAcks: () => acks.map((a) => ({ ...a })),
    getConnectionsOpenCount: () => connectionsOpenCount,
    getApiCalls: () => apiCalls.map((c) => ({ ...c })),
    injectRateLimit429(count = 1, retryAfterSec = 1) {
      rateLimitRemaining = count;
      rateLimitRetryAfterSec = retryAfterSec;
    },
    reset() {
      apiCalls.length = 0;
      acks.length = 0;
      pendingEnvelopes.clear();
      connectionsOpenCount = 0;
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
