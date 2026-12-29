import type { Redis } from 'ioredis';

const PRESENCE_TTL_SEC = 18;
const UUID_RE = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export type PresenceProjectKind = 'design' | 'motion' | 'game';

export interface ProjectPresenceRef {
  workspaceId: string;
  kind: PresenceProjectKind;
  projectId: string;
}

export interface ActiveProjectViewer {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  role?: 'owner' | 'admin' | 'editor' | 'member' | 'viewer';
  filePath?: string;
}

export interface PresenceService {
  touch(ref: ProjectPresenceRef, viewer: ActiveProjectViewer): Promise<ActiveProjectViewer[]>;
  clear(ref: ProjectPresenceRef): Promise<void>;
  close(): void;
}

const keyOf = ({ workspaceId, kind, projectId }: ProjectPresenceRef) =>
  `og:presence:v1:${encodeURIComponent(workspaceId)}:${kind}:${encodeURIComponent(projectId)}`;

// One atomic operation across replicas. Uses Redis TIME for per-member leases;
// EXPIRE reclaims the entire hash after the last viewer stops polling.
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

export function sanitizePresenceDisplayName(raw: string | null | undefined, userId: string): string {
  const name = raw?.trim() ?? '';
  if (!name || name === userId || UUID_RE.test(name)) return '';
  return name.slice(0, 120);
}

export function sanitizePresenceFilePath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  if (/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(trimmed)) return undefined;
  if (!trimmed.split('/').every((part) => part && part !== '.' && part !== '..')) return undefined;
  return trimmed;
}

function normalizeViewer(viewer: ActiveProjectViewer): ActiveProjectViewer {
  const displayName = sanitizePresenceDisplayName(viewer.displayName, viewer.userId);
  const avatarUrl = typeof viewer.avatarUrl === 'string' && viewer.avatarUrl.trim() ? viewer.avatarUrl.trim() : null;
  const filePath = sanitizePresenceFilePath(viewer.filePath);
  return {
    userId: viewer.userId,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(viewer.role ? { role: viewer.role } : {}),
    ...(filePath ? { filePath } : {}),
  };
}

function sortViewers(viewers: ActiveProjectViewer[]): ActiveProjectViewer[] {
  return viewers.sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
}

export function createPresenceService(redis?: Pick<Redis, 'eval' | 'del'>): PresenceService {
  type Room = Map<string, { viewer: ActiveProjectViewer; timer: ReturnType<typeof setTimeout> }>;
  const rooms = new Map<string, Room>();

  function clearLocalRoom(key: string) {
    const room = rooms.get(key);
    if (!room) return;
    for (const entry of room.values()) clearTimeout(entry.timer);
    rooms.delete(key);
  }

  function touchLocal(key: string, viewer: ActiveProjectViewer): ActiveProjectViewer[] {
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
          const rows = (await redis.eval(
            POLL_LUA,
            1,
            key,
            viewer.userId,
            JSON.stringify(viewer),
            PRESENCE_TTL_SEC,
          )) as string[];
          const parsed: ActiveProjectViewer[] = [];
          for (const row of rows) {
            try {
              parsed.push(JSON.parse(row) as ActiveProjectViewer);
            } catch {
              // Ignore malformed presence rows.
            }
          }
          return sortViewers(parsed);
        } catch {
          // Presence is best-effort; fall back to local memory rather than failing the editor.
        }
      }
      return touchLocal(key, viewer);
    },
    async clear(ref) {
      const key = keyOf(ref);
      clearLocalRoom(key);
      if (redis) {
        try {
          await redis.del(key);
        } catch {
          // Best-effort cleanup.
        }
      }
    },
    close() {
      for (const key of rooms.keys()) clearLocalRoom(key);
    },
  };
}
