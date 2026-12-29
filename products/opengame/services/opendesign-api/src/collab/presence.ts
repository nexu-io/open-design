import type { DesignActiveViewer } from '@open-design/contracts';
import { Redis } from 'ioredis';
import type { DesignAuthContext } from '../contracts/auth.js';
import type { ProjectRef } from './projects.js';

const ttl = 18;
const keyOf = ({ workspaceId, projectId }: ProjectRef) =>
  `od:presence:v1:${encodeURIComponent(workspaceId)}:${encodeURIComponent(projectId)}`;

export interface PresenceStore {
  touch(ref: ProjectRef, viewer: DesignActiveViewer): Promise<DesignActiveViewer[]>;
  clear(ref: ProjectRef): Promise<void>;
  close(): void;
}

export function viewer(context: DesignAuthContext, path?: string | null): DesignActiveViewer {
  const { workspaceMemberId: memberId, role, avatarUrl } = context;
  const name = context.displayName?.trim() ?? '';
  const opaque = name === memberId || name === context.appUserId ||
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(name);
  const safe = path && path.length <= 512 && !/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..');
  return { memberId, role, displayName: opaque ? '' : name,
    ...(avatarUrl && { avatarUrl }), ...(safe && { filePath: path }) };
}

// One atomic operation across pods. Use Redis time for per-member leases;
// EXPIRE reclaims the entire hash after the last viewer stops polling.
const poll = `
local now = tonumber(redis.call('TIME')[1])
redis.call('HSET', KEYS[1], ARGV[1], now .. ':' .. ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
local rows = redis.call('HGETALL', KEYS[1])
local active = {}
for i = 1, #rows, 2 do
  local at, value = string.match(rows[i+1], '^(%d+):(.*)$')
  if tonumber(at) + tonumber(ARGV[3]) > now then
    table.insert(active, value)
  else
    redis.call('HDEL', KEYS[1], rows[i])
  end
end
return active`;

export function createPresenceStore(env: NodeJS.ProcessEnv): PresenceStore {
  type Room = Map<string, { viewer: DesignActiveViewer; timer: NodeJS.Timeout }>;
  const rooms = new Map<string, Room>();
  const options = {
    lazyConnect: true, connectTimeout: 300, commandTimeout: 500, maxRetriesPerRequest: 1,
    // No queuing or replay of leases after a timeout or revocation.
    socketTimeout: 450, enableOfflineQueue: false, autoResendUnfulfilledCommands: false,
    retryStrategy: () => null,
    ...(env.REDIS_PASSWORD && { password: env.REDIS_PASSWORD }),
  };
  const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, options)
    : env.REDIS_HOST ? new Redis({ ...options, host: env.REDIS_HOST }) : undefined;
  redis?.on('error', () => console.warn('Presence Redis connection failed'));

  let connecting: Promise<void> | undefined;
  async function ready(client: Redis) {
    if (client.status === 'ready') return;
    connecting ??= client.connect().finally(() => { connecting = undefined; });
    await connecting;
  }

  function clearRoom(key: string) {
    rooms.get(key)?.forEach(entry => clearTimeout(entry.timer));
    rooms.delete(key);
  }
  return {
    async touch(ref, member) {
      const key = keyOf(ref);
      let members: DesignActiveViewer[];
      if (redis) {
        await ready(redis);
        const result = await redis.eval(poll, 1, key, member.memberId, JSON.stringify(member), ttl) as string[];
        members = result.map(row => JSON.parse(row));
      } else {
        const room: Room = rooms.get(key) ?? new Map();
        rooms.set(key, room);
        clearTimeout(room.get(member.memberId)?.timer);
        const timer = setTimeout(() => {
          room.delete(member.memberId);
          if (!room.size) rooms.delete(key);
        }, ttl * 1000).unref();
        room.set(member.memberId, { viewer: member, timer });
        members = Array.from(room.values(), entry => entry.viewer);
      }
      return members.sort((a, b) => a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0);
    },
    async clear(ref) {
      try {
        if (!redis) return clearRoom(keyOf(ref));
        await ready(redis);
        await redis.del(keyOf(ref));
      } catch { console.warn('Presence cleanup failed'); }
    },
    close() {
      redis?.disconnect();
      for (const key of rooms.keys()) clearRoom(key);
    },
  };
}
