import { randomUUID } from 'node:crypto';
import type {
  SuperAgentCluster,
  SuperAgentClusterOwner,
  SuperAgentControlCommand,
  SuperAgentControlRequestCommand,
  SuperAgentControlResult,
  SuperAgentOwnerCluster,
  SuperAgentStreamPacket,
} from '../contracts/super-agent-cluster.ts';
import type { EventBusListener } from '../infra/redis.ts';
import { PROCESS_TURN_HOLDER } from './agent-turns.ts';

/** How long a queued message's session key stays in Redis waiting for its turn to drain. */
const QUEUED_SESSION_TTL_SEC = 24 * 60 * 60;
/** Default wait for the turn-holding replica to acknowledge a cross-Pod control command. */
export const DEFAULT_CLUSTER_CONTROL_TIMEOUT_MS = 2_500;

export interface SuperAgentClusterRedisHash {
  hset(key: string, field: string, value: string): Promise<unknown>;
  hget(key: string, field: string): Promise<string | null>;
  hdel(key: string, ...fields: string[]): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  expire(key: string, seconds: number): Promise<unknown>;
}

export interface SuperAgentClusterEventBus {
  publish(channel: string, payload: unknown): Promise<number>;
  subscribe(channel: string, listener: EventBusListener): Promise<() => Promise<void>>;
  /** Called when subscriptions are live again after a disconnect; messages published meanwhile were lost. */
  onReconnect?(listener: () => void): () => void;
}

interface ControlWireRequest {
  reqId?: string;
  replyChannel?: string;
  senderId: string;
  chatId: string;
  command: SuperAgentControlCommand;
}

interface ControlWireAck {
  reqId: string;
  result: SuperAgentControlResult;
}

function streamChannel(owner: SuperAgentClusterOwner, chatId: string): string {
  return `og:sa:events:${owner.workspaceId}:${owner.userId}:${chatId}`;
}

function controlChannel(owner: SuperAgentClusterOwner, chatId: string): string {
  return `og:sa:ctrl:${owner.workspaceId}:${owner.userId}:${chatId}`;
}

function queuedSessionKey(owner: SuperAgentClusterOwner, chatId: string): string {
  return `og:sa:qsess:${owner.workspaceId}:${owner.userId}:${chatId}`;
}

function ackChannel(instanceId: string): string {
  return `og:sa:ack:${instanceId}`;
}

const SESSION_REVOKED_CHANNEL = 'og:sa:session-revoked';
const TURN_DETACHED_CHANNEL = 'og:sa:turn-detached';

function isStreamPacket(value: unknown): value is SuperAgentStreamPacket {
  const packet = value as Partial<SuperAgentStreamPacket> | null;
  return Boolean(
    packet
    && typeof packet.senderId === 'string'
    && typeof packet.holdToken === 'string'
    && typeof packet.eventId === 'string'
    && (packet.event === 'chat' || packet.event === 'chat-patch')
    && typeof packet.data === 'string',
  );
}

function isControlRequest(value: unknown): value is ControlWireRequest {
  const req = value as Partial<ControlWireRequest> | null;
  const cmd = req?.command as Partial<SuperAgentControlCommand> | undefined;
  return Boolean(
    req
    && typeof req.senderId === 'string'
    && typeof req.chatId === 'string'
    && cmd
    && (
      cmd.kind === 'stop'
      || cmd.kind === 'approve'
      || (cmd.kind === 'switch-model' && typeof cmd.model === 'string' && cmd.model.trim().length > 0)
      || cmd.kind === 'remove'
      || cmd.kind === 'sync-snapshot'
    ),
  );
}

function isControlAck(value: unknown): value is ControlWireAck {
  const ack = value as Partial<ControlWireAck> | null;
  return Boolean(
    ack
    && typeof ack.reqId === 'string'
    && ack.result
    && typeof (ack.result as { ok?: unknown }).ok === 'boolean',
  );
}

/**
 * Cross-replica coordinator backed by Redis Pub/Sub (`RedisEventBus`) and Redis Hashes (`ioredis`) (OPEND-6159).
 */
export function createRedisSuperAgentCluster(options: {
  redis: SuperAgentClusterRedisHash;
  eventBus: SuperAgentClusterEventBus;
  instanceId?: string;
}): SuperAgentCluster {
  const { redis, eventBus } = options;
  const instanceId = options.instanceId ?? PROCESS_TURN_HOLDER;
  const myAckChannel = ackChannel(instanceId);

  let ackSubscription: Promise<() => Promise<void>> | null = null;
  let closed = false;
  const pendingAcks = new Map<string, {
    resolve: (result: SuperAgentControlResult | null) => void;
    timer: NodeJS.Timeout;
  }>();
  const activeUnsubscribes = new Set<() => Promise<void>>();

  const trackSubscription = async (subscribePromise: Promise<() => Promise<void>>): Promise<() => Promise<void>> => {
    const release = await subscribePromise;
    if (closed) {
      await release().catch(() => {});
      return async () => {};
    }
    let done = false;
    const tracked = async () => {
      if (done) return;
      done = true;
      activeUnsubscribes.delete(tracked);
      await release().catch(() => {});
    };
    activeUnsubscribes.add(tracked);
    return tracked;
  };

  const ensureAckSubscribed = async (): Promise<void> => {
    if (!ackSubscription) {
      ackSubscription = eventBus.subscribe(myAckChannel, (payload) => {
        if (!isControlAck(payload)) return;
        const pending = pendingAcks.get(payload.reqId);
        if (!pending) return;
        pendingAcks.delete(payload.reqId);
        clearTimeout(pending.timer);
        pending.resolve(payload.result);
      }).catch((error) => {
        ackSubscription = null;
        throw error;
      });
    }
    await ackSubscription;
  };

  return {
    instanceId,

    forOwner(owner: SuperAgentClusterOwner): SuperAgentOwnerCluster {
      return {
        instanceId,

        async publishStream(chatId, packet) {
          if (closed) return;
          const fullPacket: SuperAgentStreamPacket = { ...packet, senderId: instanceId };
          await eventBus.publish(streamChannel(owner, chatId), fullPacket);
        },

        async subscribeStream(chatId, onPacket) {
          return trackSubscription(
            eventBus.subscribe(streamChannel(owner, chatId), (payload) => {
              if (!isStreamPacket(payload) || payload.senderId === instanceId) return;
              onPacket(payload);
            }),
          );
        },

        async handleChatControl(chatId, handler) {
          return trackSubscription(
            eventBus.subscribe(controlChannel(owner, chatId), (payload) => {
              if (!isControlRequest(payload) || payload.senderId === instanceId || payload.chatId !== chatId) return;
              void (async () => {
                let result: SuperAgentControlResult | null;
                try {
                  result = await handler(payload.command);
                } catch (error) {
                  const err = error as Error & { status?: number; code?: string };
                  result = {
                    ok: false,
                    message: err?.message || 'Control command failed',
                    ...(typeof err?.status === 'number' ? { status: err.status } : {}),
                    ...(typeof err?.code === 'string' ? { code: err.code } : {}),
                  };
                }
                if (result && payload.reqId && payload.replyChannel && !closed) {
                  const ack: ControlWireAck = { reqId: payload.reqId, result };
                  await eventBus.publish(payload.replyChannel, ack).catch(() => {});
                }
              })();
            }),
          );
        },

        async requestChatControl(
          chatId: string,
          command: SuperAgentControlRequestCommand,
          timeoutMs = DEFAULT_CLUSTER_CONTROL_TIMEOUT_MS,
        ): Promise<SuperAgentControlResult | null> {
          if (closed) return null;
          await ensureAckSubscribed();
          const reqId = randomUUID();
          return new Promise<SuperAgentControlResult | null>((resolve) => {
            const timer = setTimeout(() => {
              pendingAcks.delete(reqId);
              resolve(null);
            }, timeoutMs);
            timer.unref();
            pendingAcks.set(reqId, { resolve, timer });
            const wire: ControlWireRequest = {
              reqId,
              replyChannel: myAckChannel,
              senderId: instanceId,
              chatId,
              command,
            };
            void eventBus.publish(controlChannel(owner, chatId), wire).catch(() => {
              const current = pendingAcks.get(reqId);
              if (!current) return;
              pendingAcks.delete(reqId);
              clearTimeout(current.timer);
              resolve(null);
            });
          });
        },

        onStreamReconnect(listener) {
          return eventBus.onReconnect?.(listener) ?? (() => {});
        },

        async requestStreamSync(chatId: string): Promise<void> {
          if (closed) return;
          const wire: ControlWireRequest = {
            senderId: instanceId,
            chatId,
            command: { kind: 'sync-snapshot' },
          };
          await eventBus.publish(controlChannel(owner, chatId), wire);
        },

        async saveQueuedSession(chatId, queueId, sessionKey) {
          const key = queuedSessionKey(owner, chatId);
          await redis.hset(key, queueId, sessionKey);
          await redis.expire(key, QUEUED_SESSION_TTL_SEC);
        },

        async readQueuedSession(chatId, queueId) {
          return redis.hget(queuedSessionKey(owner, chatId), queueId);
        },

        async deleteQueuedSession(chatId, queueId) {
          await redis.hdel(queuedSessionKey(owner, chatId), queueId);
        },

        async clearQueuedSessions(chatId) {
          await redis.del(queuedSessionKey(owner, chatId));
        },

        async publishTurnDetached(chatId) {
          if (closed) return;
          await eventBus.publish(TURN_DETACHED_CHANNEL, {
            senderId: instanceId,
            workspaceId: owner.workspaceId,
            userId: owner.userId,
            chatId,
          });
        },
      };
    },

    async publishSessionRevoked(sessionKey: string): Promise<void> {
      if (closed || !sessionKey) return;
      await eventBus.publish(SESSION_REVOKED_CHANNEL, { senderId: instanceId, sessionKey });
    },

    async subscribeSessionRevoked(onRevoke: (sessionKey: string) => void): Promise<() => Promise<void>> {
      return trackSubscription(
        eventBus.subscribe(SESSION_REVOKED_CHANNEL, (payload) => {
          const msg = payload as { senderId?: unknown; sessionKey?: unknown } | null;
          if (!msg || msg.senderId === instanceId || typeof msg.sessionKey !== 'string' || !msg.sessionKey) return;
          onRevoke(msg.sessionKey);
        }),
      );
    },

    async publishTurnDetached(owner: SuperAgentClusterOwner, chatId: string): Promise<void> {
      if (closed) return;
      await eventBus.publish(TURN_DETACHED_CHANNEL, {
        senderId: instanceId,
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        chatId,
      });
    },

    async subscribeTurnDetached(
      onDetached: (owner: SuperAgentClusterOwner, chatId: string) => void,
    ): Promise<() => Promise<void>> {
      return trackSubscription(
        eventBus.subscribe(TURN_DETACHED_CHANNEL, (payload) => {
          const msg = payload as {
            senderId?: unknown;
            workspaceId?: unknown;
            userId?: unknown;
            chatId?: unknown;
          } | null;
          if (
            !msg
            || msg.senderId === instanceId
            || typeof msg.workspaceId !== 'string'
            || typeof msg.userId !== 'string'
            || typeof msg.chatId !== 'string'
          ) return;
          onDetached({ workspaceId: msg.workspaceId, userId: msg.userId }, msg.chatId);
        }),
      );
    },

    async close(): Promise<void> {
      closed = true;
      for (const [reqId, pending] of pendingAcks) {
        pendingAcks.delete(reqId);
        clearTimeout(pending.timer);
        pending.resolve(null);
      }
      const releases = [...activeUnsubscribes];
      activeUnsubscribes.clear();
      if (ackSubscription) {
        const ackRelease = await ackSubscription.catch(() => null);
        ackSubscription = null;
        if (ackRelease) releases.push(ackRelease);
      }
      await Promise.allSettled(releases.map(release => release()));
    },
  };
}

/**
 * Shared in-memory Redis Hash + Pub/Sub hub for multi-replica tests: every node runs through
 * `createRedisSuperAgentCluster` with JSON wire serialization, exercising the exact production protocol.
 */
export function createMemorySuperAgentClusterHub() {
  const hashes = new Map<string, Map<string, string>>();
  const channels = new Map<string, Set<EventBusListener>>();
  const reconnectListeners = new Set<() => void>();

  const redis: SuperAgentClusterRedisHash = {
    async hset(key, field, value) {
      let map = hashes.get(key);
      if (!map) {
        map = new Map();
        hashes.set(key, map);
      }
      map.set(field, value);
      return 1;
    },
    async hget(key, field) {
      return hashes.get(key)?.get(field) ?? null;
    },
    async hdel(key, ...fields) {
      const map = hashes.get(key);
      if (!map) return 0;
      let removed = 0;
      for (const field of fields) {
        if (map.delete(field)) removed += 1;
      }
      if (!map.size) hashes.delete(key);
      return removed;
    },
    async del(...keys) {
      let removed = 0;
      for (const key of keys) {
        if (hashes.delete(key)) removed += 1;
      }
      return removed;
    },
    async expire() {
      return 1;
    },
  };

  const eventBus: SuperAgentClusterEventBus = {
    async publish(channel, payload) {
      const listeners = channels.get(channel);
      if (!listeners?.size) return 0;
      const serialized = JSON.stringify(payload);
      const snapshot = [...listeners];
      queueMicrotask(() => {
        for (const listener of snapshot) {
          if (!channels.get(channel)?.has(listener)) continue;
          try {
            listener(JSON.parse(serialized), channel);
          } catch {
            // Isolate listener errors like RedisEventBus.
          }
        }
      });
      return snapshot.length;
    },
    async subscribe(channel, listener) {
      let set = channels.get(channel);
      if (!set) {
        set = new Set();
        channels.set(channel, set);
      }
      set.add(listener);
      return async () => {
        const current = channels.get(channel);
        if (!current) return;
        current.delete(listener);
        if (!current.size) channels.delete(channel);
      };
    },
    onReconnect(listener) {
      reconnectListeners.add(listener);
      return () => {
        reconnectListeners.delete(listener);
      };
    },
  };

  return {
    redis,
    eventBus,
    /** Tests: the shared Pub/Sub connection came back after a disconnect. */
    reconnect() {
      for (const listener of [...reconnectListeners]) listener();
    },
    replica(instanceId: string): SuperAgentCluster {
      return createRedisSuperAgentCluster({ redis, eventBus, instanceId });
    },
  };
}
