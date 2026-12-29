import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Redis } from 'ioredis';
import { dataDirKey } from '../../shared/cloud-data-dir.ts';
import type {
  Reserve3dSpendSlotInput,
  Reserve3dSpendSlotResult,
  Spend3dBudgetStore,
} from '../../shared/spend-3d-budget.ts';

/** Scope ledger lifetime in Redis (24 hours from latest activity). */
export const SPEND_3D_BUDGET_TTL_SEC = 24 * 60 * 60;

/** Uncommitted reservations older than this are pruned on reserve so crashed pods cannot leak budget. */
export const SPEND_3D_UNCOMMITTED_TTL_MS = 15 * 60 * 1000;

const SLOT_FIELD_PREFIX = 'slot:';

/**
 * Atomic Lua script to prune stale uncommitted slots, deduplicate by requestId,
 * enforce `usedUnits + units <= capUnits` (unless `allowOverCap == 1`), and record the slot.
 *
 * KEYS[1]: scope hash key
 * ARGV[1]: slot field (`slot:<requestId>`)
 * ARGV[2]: requested units (integer >= 0)
 * ARGV[3]: capUnits (integer >= 0)
 * ARGV[4]: allowOverCap (`1` or `0`)
 * ARGV[5]: ttlSec (integer > 0)
 * ARGV[6]: nowMs (integer)
 * ARGV[7]: uncommittedTtlMs (integer > 0)
 *
 * Returns `{ allowed (0|1), deduplicated (0|1), owned (0|1), usedUnits, projectedUnits }`.
 */
export const SPEND_3D_RESERVE_LUA = `
local key = KEYS[1]
local targetField = ARGV[1]
local units = tonumber(ARGV[2]) or 0
local capUnits = tonumber(ARGV[3]) or 0
local allowOverCap = tonumber(ARGV[4]) or 0
local ttlSec = tonumber(ARGV[5]) or 86400
local nowMs = tonumber(ARGV[6]) or 0
local uncommittedTtlMs = tonumber(ARGV[7]) or 900000

local raw = redis.call('HGETALL', key)
local usedUnits = 0
local hasTarget = 0

for i = 1, #raw, 2 do
  local field = raw[i]
  local value = raw[i + 1]
  local uStr, cStr, tStr = string.match(value, '^(%d+):([01]):(%d+)$')
  local entryUnits = tonumber(uStr) or 0
  local committed = tonumber(cStr) or 0
  local reservedAt = tonumber(tStr) or 0
  if committed == 0 and uncommittedTtlMs > 0 and (nowMs - reservedAt) > uncommittedTtlMs then
    redis.call('HDEL', key, field)
  else
    usedUnits = usedUnits + entryUnits
    if field == targetField then
      hasTarget = 1
    end
  end
end

if hasTarget == 1 then
  redis.call('EXPIRE', key, ttlSec)
  return { 1, 1, 0, usedUnits, usedUnits }
end

local projected = usedUnits + units
if projected > capUnits and allowOverCap == 0 then
  if usedUnits > 0 then
    redis.call('EXPIRE', key, ttlSec)
  end
  return { 0, 0, 0, usedUnits, projected }
end

redis.call('HSET', key, targetField, tostring(units) .. ':0:' .. tostring(nowMs))
redis.call('EXPIRE', key, ttlSec)
return { 1, 0, 1, projected, projected }
`;

/**
 * Atomic Lua script to mark an existing reserved slot as committed so it can no longer be rolled back.
 * Returns `1` if the slot existed and was committed, `0` otherwise.
 */
export const SPEND_3D_COMMIT_LUA = `
local key = KEYS[1]
local targetField = ARGV[1]
local ttlSec = tonumber(ARGV[2]) or 86400
local value = redis.call('HGET', key, targetField)
if not value then return 0 end
local uStr, _, tStr = string.match(value, '^(%d+):([01]):(%d+)$')
if not uStr then return 0 end
redis.call('HSET', key, targetField, uStr .. ':1:' .. tStr)
redis.call('EXPIRE', key, ttlSec)
return 1
`;

/**
 * Atomic Lua script to release an uncommitted slot. Committed slots cannot be rolled back.
 * Returns `1` if rolled back, `0` otherwise.
 */
export const SPEND_3D_ROLLBACK_LUA = `
local key = KEYS[1]
local targetField = ARGV[1]
local ttlSec = tonumber(ARGV[2]) or 86400
local value = redis.call('HGET', key, targetField)
if not value then return 0 end
local _, cStr = string.match(value, '^(%d+):([01]):(%d+)$')
if cStr == '1' then return 0 end
redis.call('HDEL', key, targetField)
if redis.call('HLEN', key) == 0 then
  redis.call('DEL', key)
else
  redis.call('EXPIRE', key, ttlSec)
end
return 1
`;

export type Spend3dRedisClient = Pick<Redis, 'eval' | 'hgetall' | 'hget' | 'del'>;

export interface RedisSpend3dBudgetStoreOptions {
  /** Cloud data root (`APP_DATA_DIR`) so per-pod workspace directories normalize to the shared `ws/<ws>/u/<user>` key. */
  dataDir?: string;
  /** Redis key prefix (default `om:3d-budget:v1:`). */
  keyPrefix?: string;
  /** Scope ledger TTL in seconds (default 24h). */
  ttlSec?: number;
  /** Expiry for uncommitted reservations in milliseconds (default 15m). */
  uncommittedTtlMs?: number;
  /** Clock override for deterministic tests. */
  now?: () => number;
}

function parseSlotValue(raw: string | undefined): { units: number; committed: boolean; reservedAt: number } | null {
  if (!raw) return null;
  const match = /^(\d+):([01]):(\d+)$/.exec(raw);
  if (!match) return null;
  return {
    units: Number(match[1]),
    committed: match[2] === '1',
    reservedAt: Number(match[3]),
  };
}

/**
 * Multi-replica Redis-backed 3D generation weighted budget store (OPEND-6572).
 *
 * Uses atomic Lua scripts so concurrent 3D requests across horizontally scaled API replicas
 * and rolling restarts share one authoritative budget ledger per `(ownerKey, scopeId)`.
 */
export class RedisSpend3dBudgetStore implements Spend3dBudgetStore {
  private readonly redis: Spend3dRedisClient;
  private readonly dataDir?: string;
  private readonly keyPrefix: string;
  private readonly ttlSec: number;
  private readonly uncommittedTtlMs: number;
  private readonly now: () => number;

  constructor(redis: Spend3dRedisClient, options: RedisSpend3dBudgetStoreOptions = {}) {
    this.redis = redis;
    this.dataDir = options.dataDir;
    this.keyPrefix = options.keyPrefix ?? 'om:3d-budget:v1:';
    this.ttlSec = Math.max(1, Math.floor(options.ttlSec ?? SPEND_3D_BUDGET_TTL_SEC));
    this.uncommittedTtlMs = Math.max(1, Math.floor(options.uncommittedTtlMs ?? SPEND_3D_UNCOMMITTED_TTL_MS));
    this.now = options.now ?? (() => Date.now());
  }

  /** Normalize workspaceDir across replicas so different pod mount roots share the same key. */
  scopeRedisKey(workspaceDir: string, scopeId: string): string {
    const ownerKey = this.dataDir ? dataDirKey(workspaceDir, this.dataDir) : path.resolve(workspaceDir);
    const digest = createHash('sha256').update(`${ownerKey}::${scopeId}`).digest('hex');
    return `${this.keyPrefix}${digest}`;
  }

  private slotField(requestId: string): string {
    return `${SLOT_FIELD_PREFIX}${requestId}`;
  }

  async reserve(input: Reserve3dSpendSlotInput): Promise<Reserve3dSpendSlotResult> {
    const key = this.scopeRedisKey(input.workspaceDir, input.scopeId);
    const units = Math.max(0, Math.floor(input.units));
    const capUnits = Math.max(0, Math.floor(input.capUnits));
    const result = await this.redis.eval(
      SPEND_3D_RESERVE_LUA,
      1,
      key,
      this.slotField(input.requestId),
      String(units),
      String(capUnits),
      input.allowOverCap ? '1' : '0',
      String(this.ttlSec),
      String(Math.floor(this.now())),
      String(this.uncommittedTtlMs),
    );
    const [allowedRaw, dedupRaw, ownedRaw, usedRaw, projectedRaw] = Array.isArray(result)
      ? result.map(value => Number(value))
      : [0, 0, 0, 0, units];
    const usedUnits = Number.isFinite(usedRaw) ? usedRaw : 0;
    const projectedUnits = Number.isFinite(projectedRaw) ? projectedRaw : usedUnits + units;
    const remainingUnits = Math.max(0, capUnits - usedUnits);

    if (allowedRaw === 1) {
      return {
        allowed: true,
        deduplicated: dedupRaw === 1,
        owned: ownedRaw === 1,
        usedUnits,
        requestedUnits: units,
        projectedUnits,
        capUnits,
        remainingUnits,
        scopeId: input.scopeId,
      };
    }
    return {
      allowed: false,
      overCap: true,
      deduplicated: false,
      owned: false,
      usedUnits,
      requestedUnits: units,
      projectedUnits,
      capUnits,
      remainingUnits,
      scopeId: input.scopeId,
    };
  }

  async commit(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean> {
    const key = this.scopeRedisKey(workspaceDir, scopeId);
    const res = await this.redis.eval(
      SPEND_3D_COMMIT_LUA,
      1,
      key,
      this.slotField(requestId),
      String(this.ttlSec),
    );
    return Number(res) === 1;
  }

  async isCommitted(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean> {
    const key = this.scopeRedisKey(workspaceDir, scopeId);
    const raw = await this.redis.hget(key, this.slotField(requestId));
    return Boolean(parseSlotValue(raw ?? undefined)?.committed);
  }

  async rollback(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean> {
    const key = this.scopeRedisKey(workspaceDir, scopeId);
    const res = await this.redis.eval(
      SPEND_3D_ROLLBACK_LUA,
      1,
      key,
      this.slotField(requestId),
      String(this.ttlSec),
    );
    return Number(res) === 1;
  }

  async getUsage(workspaceDir: string, scopeId: string): Promise<{ usedUnits: number; requestIds: string[] }> {
    const key = this.scopeRedisKey(workspaceDir, scopeId);
    const entries = await this.redis.hgetall(key);
    const nowMs = this.now();
    let usedUnits = 0;
    const requestIds: string[] = [];
    for (const [field, raw] of Object.entries(entries ?? {})) {
      if (!field.startsWith(SLOT_FIELD_PREFIX)) continue;
      const parsed = parseSlotValue(raw);
      if (!parsed) continue;
      if (!parsed.committed && (nowMs - parsed.reservedAt) > this.uncommittedTtlMs) continue;
      usedUnits += parsed.units;
      requestIds.push(field.slice(SLOT_FIELD_PREFIX.length));
    }
    return { usedUnits, requestIds };
  }

  async reset(workspaceDir?: string, scopeId?: string): Promise<void> {
    if (!workspaceDir || !scopeId) return;
    await this.redis.del(this.scopeRedisKey(workspaceDir, scopeId));
  }
}
