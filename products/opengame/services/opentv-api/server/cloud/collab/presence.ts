import { Redis } from 'ioredis';

const PRESENCE_TTL_SEC = 18;
const UUID_RE = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export interface OpenTvPresenceRef {
  workspaceId: string;
  projectId: string;
}

export interface OpenTvActiveViewer {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  role?: 'owner' | 'admin' | 'editor' | 'member' | 'viewer';
}

export interface OpenTvPresenceStore {
  touch(ref: OpenTvPresenceRef, viewer: OpenTvActiveViewer): Promise<OpenTvActiveViewer[]>;
  clear(ref: OpenTvPresenceRef): Promise<void>;
  close(): void;
}

const keyOf = ({ workspaceId, projectId }: OpenTvPresenceRef) =>
  `otv:presence:v1:${encodeURIComponent(workspaceId)}:${encodeURIComponent(projectId)}`;

const POLL_LUA = `
local now = tonumber(redis.call('TIME')[1])
redis.call('HSET', KEYS[1], ARGV[1], now .. ':' .. ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
local rows = redis.call('HGETALL', KEYS[1])
local active = {}
for i = 1, #rows, 2 do
  local at, value = string.match(rows[i+1], '^(%d+):(.*)$')
  if at and tonumber(at) + tonumber(ARGV[3]) > now then
    table.insert(active, value)
  else
    redis.call('HDEL', KEYS[1], rows[i])
  end
end
return active`;

function normalizeViewer(viewer: OpenTvActiveViewer): OpenTvActiveViewer {
  const rawName = viewer.displayName?.trim() ?? '';
  const displayName = !rawName || rawName === viewer.userId || UUID_RE.test(rawName) ? '' : rawName.slice(0, 120);
  const avatarUrl = typeof viewer.avatarUrl === 'string' && viewer.avatarUrl.trim() ? viewer.avatarUrl.trim() : null;
  return {
    userId: viewer.userId,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(viewer.role ? { role: viewer.role } : {}),
  };
}

function sortViewers(viewers: OpenTvActiveViewer[]): OpenTvActiveViewer[] {
  return viewers.sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
}

export function createOpenTvPresenceStore(env?: NodeJS.ProcessEnv): OpenTvPresenceStore {
  type Room = Map<string, { viewer: OpenTvActiveViewer; timer: ReturnType<typeof setTimeout> }>;
  const rooms = new Map<string, Room>();
  const options = {
    lazyConnect: true,
    connectTimeout: 300,
    commandTimeout: 500,
    maxRetriesPerRequest: 1,
    socketTimeout: 450,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    retryStrategy: () => null,
    ...(env?.REDIS_PASSWORD ? { password: env.REDIS_PASSWORD } : {}),
  };
  const redis = env?.REDIS_URL
    ? new Redis(env.REDIS_URL, options)
    : env?.REDIS_HOST
      ? new Redis({ ...options, host: env.REDIS_HOST })
      : undefined;
  redis?.on('error', () => {
    // Presence degrades gracefully to local memory when Redis is unreachable.
  });

  let connecting: Promise<void> | undefined;
  async function ensureReady(client: Redis): Promise<void> {
    if (client.status === 'ready') return;
    connecting ??= client.connect().finally(() => {
      connecting = undefined;
    });
    await connecting;
  }

  function clearLocalRoom(key: string) {
    const room = rooms.get(key);
    if (!room) return;
    for (const entry of room.values()) clearTimeout(entry.timer);
    rooms.delete(key);
  }

  function touchLocal(key: string, viewer: OpenTvActiveViewer): OpenTvActiveViewer[] {
    const room: Room = rooms.get(key) ?? new Map();
    rooms.set(key, room);
    const existing = room.get(viewer.userId);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      room.delete(viewer.userId);
      if (!room.size) rooms.delete(key);
    }, PRESENCE_TTL_SEC * 1000);
    if (typeof (timer as NodeJS.Timeout).unref === 'function') {
      (timer as NodeJS.Timeout).unref();
    }
    room.set(viewer.userId, { viewer, timer });
    return sortViewers(Array.from(room.values(), (entry) => entry.viewer));
  }

  return {
    async touch(ref, rawViewer) {
      const key = keyOf(ref);
      const viewer = normalizeViewer(rawViewer);
      if (redis) {
        try {
          await ensureReady(redis);
          const rows = (await redis.eval(
            POLL_LUA,
            1,
            key,
            viewer.userId,
            JSON.stringify(viewer),
            PRESENCE_TTL_SEC,
          )) as string[];
          const parsed: OpenTvActiveViewer[] = [];
          for (const row of rows) {
            try {
              parsed.push(JSON.parse(row) as OpenTvActiveViewer);
            } catch {
              // Ignore malformed presence rows.
            }
          }
          return sortViewers(parsed);
        } catch {
          // Fall back to in-memory presence.
        }
      }
      return touchLocal(key, viewer);
    },
    async clear(ref) {
      const key = keyOf(ref);
      clearLocalRoom(key);
      if (redis) {
        try {
          await ensureReady(redis);
          await redis.del(key);
        } catch {
          // Best-effort cleanup.
        }
      }
    },
    close() {
      redis?.disconnect();
      for (const key of rooms.keys()) clearLocalRoom(key);
    },
  };
}
