import assert from 'node:assert/strict';
import test from 'node:test';
import { get3dSpendBudgetStore, set3dSpendBudgetStore } from '../../shared/spend-3d-budget.ts';
import {
  RedisSpend3dBudgetStore,
  SPEND_3D_COMMIT_LUA,
  SPEND_3D_RESERVE_LUA,
  SPEND_3D_ROLLBACK_LUA,
  type Spend3dRedisClient,
} from '../../src/services/spend-3d-budget-store.ts';

/**
 * In-process atomic Redis simulator executing the exact Lua contract for
 * `SPEND_3D_RESERVE_LUA`, `SPEND_3D_COMMIT_LUA`, and `SPEND_3D_ROLLBACK_LUA`
 * with async microtask hops to model concurrent cross-pod network calls.
 */
function createSharedFakeRedis() {
  const hashes = new Map<string, Map<string, string>>();
  const ttls = new Map<string, number>();

  const yieldTick = () => new Promise<void>(resolve => setImmediate(resolve));

  const client: Spend3dRedisClient = {
    async eval(script: string | Buffer, numKeys: number, ...args: (string | number | Buffer)[]) {
      await yieldTick();
      const sql = String(script);
      assert.equal(numKeys, 1);
      const key = String(args[0]);
      const argv = args.slice(1).map(String);

      if (sql === SPEND_3D_RESERVE_LUA) {
        const [targetField, unitsStr, capStr, allowOverCapStr, ttlStr, nowStr, uncommittedTtlStr] = argv;
        const units = Number(unitsStr) || 0;
        const capUnits = Number(capStr) || 0;
        const allowOverCap = Number(allowOverCapStr) || 0;
        const ttlSec = Number(ttlStr) || 86400;
        const nowMs = Number(nowStr) || 0;
        const uncommittedTtlMs = Number(uncommittedTtlStr) || 900000;

        let hash = hashes.get(key);
        let usedUnits = 0;
        let hasTarget = false;
        if (hash) {
          for (const [field, value] of [...hash.entries()]) {
            const match = /^(\d+):([01]):(\d+)$/.exec(value);
            const entryUnits = match ? Number(match[1]) : 0;
            const committed = match ? Number(match[2]) : 0;
            const reservedAt = match ? Number(match[3]) : 0;
            if (committed === 0 && uncommittedTtlMs > 0 && (nowMs - reservedAt) > uncommittedTtlMs) {
              hash.delete(field);
            } else {
              usedUnits += entryUnits;
              if (field === targetField) hasTarget = true;
            }
          }
        }
        if (hasTarget) {
          ttls.set(key, ttlSec);
          return [1, 1, 0, usedUnits, usedUnits];
        }
        const projected = usedUnits + units;
        if (projected > capUnits && allowOverCap === 0) {
          if (usedUnits > 0) ttls.set(key, ttlSec);
          return [0, 0, 0, usedUnits, projected];
        }
        if (!hash) {
          hash = new Map();
          hashes.set(key, hash);
        }
        hash.set(targetField, `${units}:0:${nowMs}`);
        ttls.set(key, ttlSec);
        return [1, 0, 1, projected, projected];
      }

      if (sql === SPEND_3D_COMMIT_LUA) {
        const [targetField, ttlStr] = argv;
        const hash = hashes.get(key);
        const raw = hash?.get(targetField);
        if (!raw) return 0;
        const match = /^(\d+):([01]):(\d+)$/.exec(raw);
        if (!match) return 0;
        hash!.set(targetField, `${match[1]}:1:${match[3]}`);
        ttls.set(key, Number(ttlStr) || 86400);
        return 1;
      }

      if (sql === SPEND_3D_ROLLBACK_LUA) {
        const [targetField, ttlStr] = argv;
        const hash = hashes.get(key);
        const raw = hash?.get(targetField);
        if (!raw) return 0;
        const match = /^(\d+):([01]):(\d+)$/.exec(raw);
        if (!match || match[2] === '1') return 0;
        hash!.delete(targetField);
        if (hash!.size === 0) {
          hashes.delete(key);
          ttls.delete(key);
        } else {
          ttls.set(key, Number(ttlStr) || 86400);
        }
        return 1;
      }

      throw new Error('Unexpected Lua script');
    },
    async hgetall(key: string) {
      await yieldTick();
      const hash = hashes.get(key);
      return hash ? Object.fromEntries(hash.entries()) : {};
    },
    async hget(key: string, field: string) {
      await yieldTick();
      return hashes.get(key)?.get(field) ?? null;
    },
    async del(...keys: string[]) {
      await yieldTick();
      let deleted = 0;
      for (const key of keys) {
        if (hashes.delete(key)) deleted += 1;
        ttls.delete(key);
      }
      return deleted;
    },
  } as unknown as Spend3dRedisClient;

  return { client, hashes, ttls };
}

test('RedisSpend3dBudgetStore enforces strict cap across two independent replicas with distinct pod mount paths (OPEND-6572)', async () => {
  const shared = createSharedFakeRedis();
  let clockMs = 1_700_000_000_000;
  const replicaA = new RedisSpend3dBudgetStore(shared.client, {
    dataDir: '/var/lib/pod-a',
    ttlSec: 3600,
    uncommittedTtlMs: 60_000,
    now: () => clockMs,
  });
  const replicaB = new RedisSpend3dBudgetStore(shared.client, {
    dataDir: '/var/lib/pod-b',
    ttlSec: 3600,
    uncommittedTtlMs: 60_000,
    now: () => clockMs,
  });

  const wsA = '/var/lib/pod-a/ws/11111111-1111-4111-8111-111111111111/u/22222222-2222-4222-8222-222222222222';
  const wsB = '/var/lib/pod-b/ws/11111111-1111-4111-8111-111111111111/u/22222222-2222-4222-8222-222222222222';
  const scopeId = 'conv:chat-multi-replica';

  // Different pod dataDir roots must normalize to the exact same shared Redis key.
  assert.equal(replicaA.scopeRedisKey(wsA, scopeId), replicaB.scopeRedisKey(wsB, scopeId));

  // Fire 10 concurrent 1-unit reservations across Replica A and Replica B against capUnits=3.
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, idx) => {
      const store = idx % 2 === 0 ? replicaA : replicaB;
      const workspaceDir = idx % 2 === 0 ? wsA : wsB;
      return store.reserve({
        workspaceDir,
        scopeId,
        requestId: `req-${idx}`,
        units: 1,
        capUnits: 3,
        operation: 'text_to_model',
        capabilityId: '3d-asset',
      });
    }),
  );

  const allowed = results.filter(r => r.allowed);
  const blocked = results.filter(r => !r.allowed);
  assert.equal(allowed.length, 3);
  assert.equal(blocked.length, 7);
  assert.equal((await replicaA.getUsage(wsA, scopeId)).usedUnits, 3);
  assert.equal((await replicaB.getUsage(wsB, scopeId)).usedUnits, 3);
  assert.equal(shared.ttls.get(replicaA.scopeRedisKey(wsA, scopeId)), 3600);

  // Deduplication: retrying an already-reserved requestId on the peer replica succeeds without double-charging.
  const firstAllowedIdx = results.findIndex(r => r.allowed);
  const dedup = await replicaB.reserve({
    workspaceDir: wsB,
    scopeId,
    requestId: `req-${firstAllowedIdx}`,
    units: 1,
    capUnits: 3,
    operation: 'text_to_model',
    capabilityId: '3d-asset',
  });
  assert.equal(dedup.allowed, true);
  assert.equal(dedup.deduplicated, true);
  assert.equal(dedup.owned, false);
  assert.equal(dedup.usedUnits, 3);

  // Commit on Replica A seals the slot against rollback from Replica B.
  assert.equal(await replicaA.commit(wsA, scopeId, `req-${firstAllowedIdx}`), true);
  assert.equal(await replicaB.isCommitted(wsB, scopeId, `req-${firstAllowedIdx}`), true);
  assert.equal(await replicaB.rollback(wsB, scopeId, `req-${firstAllowedIdx}`), false);

  // Rollback an uncommitted slot from the peer replica frees capacity for a new reservation.
  const secondAllowedIdx = results.findIndex((r, idx) => r.allowed && idx !== firstAllowedIdx);
  assert.equal(await replicaB.rollback(wsB, scopeId, `req-${secondAllowedIdx}`), true);
  assert.equal((await replicaA.getUsage(wsA, scopeId)).usedUnits, 2);

  // Rolling restart: a brand-new Replica C preserves committed budget and prunes crashed uncommitted slots after TTL.
  const thirdAllowedIdx = results.findIndex((r, idx) => r.allowed && idx !== firstAllowedIdx && idx !== secondAllowedIdx);
  clockMs += 120_000; // exceed 60s uncommittedTtlMs so thirdAllowedIdx (uncommitted) is reclaimed, firstAllowedIdx (committed) stays!
  const replicaC = new RedisSpend3dBudgetStore(shared.client, {
    dataDir: '/var/lib/pod-c',
    ttlSec: 3600,
    uncommittedTtlMs: 60_000,
    now: () => clockMs,
  });
  const wsC = '/var/lib/pod-c/ws/11111111-1111-4111-8111-111111111111/u/22222222-2222-4222-8222-222222222222';

  // Weighted rig_retarget (3 units) must still fail because 1 committed unit survived rolling restart (1 + 3 > 3).
  const overWeighted = await replicaC.reserve({
    workspaceDir: wsC,
    scopeId,
    requestId: 'req-rig-retarget',
    units: 3,
    capUnits: 3,
    operation: 'rig_retarget',
    capabilityId: '3d-asset',
  });
  assert.equal(overWeighted.allowed, false);
  assert.equal(overWeighted.usedUnits, 1);
  assert.equal(overWeighted.projectedUnits, 4);

  // A 2-unit reservation fits cleanly (1 committed + 2 = 3), proving thirdAllowedIdx was pruned.
  const fits = await replicaC.reserve({
    workspaceDir: wsC,
    scopeId,
    requestId: 'req-fits-after-reclaim',
    units: 2,
    capUnits: 3,
    operation: 'multiview_to_model',
    capabilityId: '3d-asset',
  });
  assert.equal(fits.allowed, true);
  assert.equal(fits.usedUnits, 3);
  assert.equal((await replicaC.getUsage(wsC, scopeId)).requestIds.includes(`req-${thirdAllowedIdx}`), false);
});

test('shared 3D budget registry wires RedisSpend3dBudgetStore cleanly across modules (OPEND-6572)', async t => {
  const shared = createSharedFakeRedis();
  const store = new RedisSpend3dBudgetStore(shared.client, { dataDir: '/data' });
  set3dSpendBudgetStore(store);
  t.after(() => set3dSpendBudgetStore(null));
  assert.strictEqual(get3dSpendBudgetStore(), store);

  const ws = '/data/ws/33333333-3333-4333-8333-333333333333/u/44444444-4444-4444-8444-444444444444';
  const scopeId = 'conv:wired-store';

  const first = await get3dSpendBudgetStore()!.reserve({
    workspaceDir: ws,
    scopeId,
    requestId: 'req-a',
    units: 3,
    capUnits: 3,
    operation: 'rig_retarget',
    capabilityId: '3d-asset',
  });
  assert.equal(first.allowed, true);
  assert.equal(first.usedUnits, 3);

  const second = await get3dSpendBudgetStore()!.reserve({
    workspaceDir: ws,
    scopeId,
    requestId: 'req-b',
    units: 1,
    capUnits: 3,
    operation: 'text_to_model',
    capabilityId: '3d-asset',
  });
  assert.equal(second.allowed, false);
  assert.equal(second.usedUnits, 3);

  assert.equal(await get3dSpendBudgetStore()!.commit(ws, scopeId, 'req-a'), true);
  assert.equal(await get3dSpendBudgetStore()!.isCommitted(ws, scopeId, 'req-a'), true);
  assert.equal(await get3dSpendBudgetStore()!.rollback(ws, scopeId, 'req-a'), false);
  assert.equal((await get3dSpendBudgetStore()!.getUsage(ws, scopeId)).usedUnits, 3);

  await get3dSpendBudgetStore()!.reset(ws, scopeId);
  assert.equal((await get3dSpendBudgetStore()!.getUsage(ws, scopeId)).usedUnits, 0);
});
