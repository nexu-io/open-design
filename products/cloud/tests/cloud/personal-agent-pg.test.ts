/**
 * Real PostgreSQL integration tests for `createPgPersonalAgentStore` and pure-cloud
 * `createPersonalAgentRuntime` (Drizzle schema tables, profile, memories, schedules,
 * messages, activities, compactions, cross-tenant isolation, pagination/search, and
 * real PG 90-day archive TTL soft-delete purge with compaction watermark repair + audit log).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getTableName } from 'drizzle-orm';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import {
  personalAgentActivities,
  personalAgentAuditLogs,
  personalAgentCompactions,
  personalAgentMemories,
  personalAgentMessages,
  personalAgentProfiles,
  personalAgentSchedules,
} from '../../src/db/schema/personal-agent.ts';
import { createPgPersonalAgentStore } from '../../src/personal-agent/pg-store.ts';
import { createPersonalAgentRoutes } from '../../src/personal-agent/routes.ts';
import { createPersonalAgentRuntime } from '../../src/personal-agent/runtime.ts';
import {
  computePgLockRetryDelayMs,
  derivePgAdvisoryLockKeys,
} from '../../src/personal-agent/store-helpers.ts';
import type {
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
} from '../../src/personal-agent/types.ts';

const ONLINE_DB_URL =
  runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL
  || runtimeEnv.source.TEST_DATABASE_URL
  || runtimeEnv.source.DATABASE_URL
  || '';

function createStubSessions(): PersonalAgentSessionsPort {
  return {
    async listSessions() { return []; },
    async inspectSession() { return null; },
    async searchSessions() { return []; },
    async createAndRunSession(_owner, input) {
      return { chatId: 'pg-chat-1', state: 'idle', assistantText: input.text, artifacts: [], approvals: [] };
    },
    async sendToSession(_owner, input) {
      return { chatId: input.chatId, state: 'idle', assistantText: input.text, artifacts: [], approvals: [] };
    },
    async stopSession() {},
    async answerSessionApproval(_owner, chatId, approvalId, accepted) {
      return { chatId, state: 'idle', assistantText: `${approvalId}:${accepted}`, artifacts: [], approvals: [] };
    },
    async renameSession() { return true; },
  };
}

test('Personal Agent PostgreSQL schema exposes all 7 Drizzle tables and store factory', () => {
  assert.equal(getTableName(personalAgentProfiles), 'personal_agent_profiles');
  assert.equal(getTableName(personalAgentMessages), 'personal_agent_messages');
  assert.equal(getTableName(personalAgentCompactions), 'personal_agent_compactions');
  assert.equal(getTableName(personalAgentMemories), 'personal_agent_memories');
  assert.equal(getTableName(personalAgentActivities), 'personal_agent_activities');
  assert.equal(getTableName(personalAgentSchedules), 'personal_agent_schedules');
  assert.equal(getTableName(personalAgentAuditLogs), 'personal_agent_audit_logs');
  assert.equal(typeof createPgPersonalAgentStore, 'function');
});

test(
  'PG PersonalAgentStore persists full lifecycle, enforces tenant isolation, and executes 90-day archive TTL purge',
  { skip: !ONLINE_DB_URL },
  async () => {
    await runMigrations({ connectionString: ONLINE_DB_URL });
    const handle = createDbHandle({ connectionString: ONLINE_DB_URL });

    const wsA = randomUUID();
    const wsB = randomUUID();
    const userA = randomUUID();
    const userB = randomUUID();
    const ownerA: PersonalAgentOwner = { workspaceId: wsA, ownerId: userA };
    const ownerB: PersonalAgentOwner = { workspaceId: wsB, ownerId: userB };

    try {
      await handle.pool.query(
        'INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2),($3,$4,$4)',
        [userA, userA, userB, userB],
      );
      await handle.pool.query(
        'INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3),($4,$5,$5,$6)',
        [wsA, wsA, userA, wsB, wsB, userB],
      );

      const store = createPgPersonalAgentStore(handle.db);
      const runtime = createPersonalAgentRuntime({
        store,
        sessions: createStubSessions(),
        publicOrigin: 'https://studio.example.com',
        autoStartArchiveMaintenance: false,
      });

      // 1. Profile & persona
      const initialProfile = await store.getProfile(ownerA);
      assert.equal(initialProfile.name, 'Odi');
      const updatedProfile = await store.updateProfile(ownerA, {
        name: 'Odi Cloud',
        persona: 'Crisp studio partner.',
      });
      assert.equal(updatedProfile.name, 'Odi Cloud');

      // 2. Memories & tenant isolation
      const memA = await store.upsertMemory(ownerA, {
        scope: 'user_profile',
        key: 'palette',
        content: 'Warm amber + midnight blue',
      });
      assert.equal((await store.listMemories(ownerA)).length, 1);
      assert.equal((await store.listMemories(ownerB)).length, 0);
      assert.equal(await store.deleteMemory(ownerB, memA.id), false);

      // 3. Schedules & tenant isolation
      const schedA = await store.createSchedule(ownerA, {
        title: 'Daily Idea',
        description: 'Daily creative brief',
        prompt: 'Pitch one poster concept',
        kind: 'briefing',
        cadence: 'daily',
        scheduleLabel: 'Every day',
        nextRunAt: new Date(Date.now() + 3600_000).toISOString(),
      });
      assert.equal((await store.listSchedules(ownerA)).length, 1);
      assert.equal(await store.deleteSchedule(ownerB, schedA.id), false);

      // 4. Messages, reactions, bilingual search, pagination, and soft-delete
      const nowMs = Date.now();
      const oldMs = nowMs - 105 * 24 * 60 * 60 * 1000;
      const recentMs = nowMs - 2 * 24 * 60 * 60 * 1000;

      const oldMsg1 = await store.appendMessage(ownerA, {
        role: 'user',
        text: 'Legacy 105-day-old brief about autumn lantern poster',
        source: { kind: 'web' },
        createdAt: new Date(oldMs).toISOString(),
      });
      const oldMsg2 = await store.appendMessage(ownerA, {
        role: 'assistant',
        text: 'Legacy 105-day-old reply with palette notes',
        source: { kind: 'web' },
        createdAt: new Date(oldMs + 60_000).toISOString(),
      });
      const recentMsg = await store.appendMessage(ownerA, {
        role: 'user',
        text: 'Recent message about 水彩橘猫海报',
        source: { kind: 'channel', platform: 'feishu', channelName: 'Design' },
        createdAt: new Date(recentMs).toISOString(),
      });

      const reacted = await store.toggleMessageReaction(ownerA, recentMsg.id, '🔥', 'user');
      assert.equal(reacted?.reactions?.[0]?.emoji, '🔥');
      assert.equal(await store.toggleMessageReaction(ownerB, recentMsg.id, '🔥', 'user'), null);

      const hits = await store.searchMessages(ownerA, { query: '水彩 橘猫', platform: 'feishu' });
      assert.equal(hits.length, 1);
      assert.equal(hits[0]!.messageId, recentMsg.id);
      assert.equal((await store.searchMessages(ownerB, { query: '水彩 橘猫' })).length, 0);

      // 5. Activity & Compaction watermark set to an expired message
      await store.upsertActivity(ownerA, {
        kind: 'memory',
        title: 'Saved palette',
        summary: 'Warm amber + midnight blue',
        status: 'completed',
      });
      await store.appendCompaction(ownerA, {
        fromMessageId: oldMsg1.id,
        toMessageId: oldMsg2.id,
        fromCreatedAt: oldMsg1.createdAt,
        toCreatedAt: oldMsg2.createdAt,
        coveredCount: 2,
        summary: 'Early autumn lantern discussion',
        mode: 'extractive',
        trigger: 'manual',
      });
      await store.updateProfile(ownerA, {
        compactedThroughMessageId: oldMsg2.id,
        compactedMessageCount: 2,
        compactedDigest: 'Early autumn lantern discussion',
        compactionCount: 1,
      });

      // 6. Real PG 90-day archive TTL purge soft-deletes old rows, repairs watermark, keeps recent row, and writes archive.ttl_purge audit
      const purge = await runtime.purgeExpiredArchive(ownerA, { retentionDays: 90 });
      assert.equal(purge.purgedCount, 2);
      assert.equal(purge.retentionDays, 90);

      assert.equal(await store.getMessageById(ownerA, oldMsg1.id), null);
      assert.equal(await store.getMessageById(ownerA, oldMsg2.id), null);
      assert.ok(await store.getMessageById(ownerA, recentMsg.id));

      const afterProfile = await store.getProfile(ownerA);
      assert.equal(afterProfile.compactedThroughMessageId, null);
      assert.equal(afterProfile.compactedMessageCount, 0);

      const audits = await store.listAuditLogs(ownerA, 20);
      assert.ok(
        audits.some((a) => a.action === 'archive.ttl_purge' && a.detail?.purgedCount === 2),
        'expected archive.ttl_purge audit row in PostgreSQL',
      );
      assert.equal((await store.listAuditLogs(ownerB, 20)).length, 0);
    } finally {
      await handle.pool.end();
    }
  },
);

test(
  'PG distributed advisory locks serialize concurrent turns FIFO across two independent PersonalAgentRuntime replicas and guard auto-compaction',
  { skip: !ONLINE_DB_URL },
  async () => {
    await runMigrations({ connectionString: ONLINE_DB_URL });
    const handleA = createDbHandle({ connectionString: ONLINE_DB_URL });
    const handleB = createDbHandle({ connectionString: ONLINE_DB_URL });

    const wsId = randomUUID();
    const userId = randomUUID();
    const owner: PersonalAgentOwner = { workspaceId: wsId, ownerId: userId };

    try {
      await handleA.pool.query(
        'INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)',
        [userId, userId],
      );
      await handleA.pool.query(
        'INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3)',
        [wsId, wsId, userId],
      );

      const storeA = createPgPersonalAgentStore(handleA.db);
      const storeB = createPgPersonalAgentStore(handleB.db);

      const timeline: string[] = [];
      let resolveReplicaAEntered!: () => void;
      const replicaAEntered = new Promise<void>((resolve) => {
        resolveReplicaAEntered = resolve;
      });
      let releaseReplicaA!: () => void;
      const replicaAHold = new Promise<void>((resolve) => {
        releaseReplicaA = resolve;
      });

      const runtimeA = createPersonalAgentRuntime({
        store: storeA,
        sessions: createStubSessions(),
        publicOrigin: 'https://studio.example.com',
        autoStartArchiveMaintenance: false,
        brain: {
          async runTurn() {
            timeline.push('A:enter');
            resolveReplicaAEntered();
            await replicaAHold;
            await storeA.updateProfile(owner, { name: 'Replica-A' });
            timeline.push('A:exit');
            return { text: 'Reply from replica A' };
          },
        },
      });

      const runtimeB = createPersonalAgentRuntime({
        store: storeB,
        sessions: createStubSessions(),
        publicOrigin: 'https://studio.example.com',
        autoStartArchiveMaintenance: false,
        brain: {
          async runTurn() {
            timeline.push('B:enter');
            const seenProfile = await storeB.getProfile(owner);
            assert.equal(seenProfile.name, 'Replica-A', 'replica B must observe replica A committed state');
            await storeB.updateProfile(owner, { name: 'Replica-B' });
            timeline.push('B:exit');
            return { text: 'Reply from replica B' };
          },
        },
      });

      // Start Replica A turn and wait until it is actively inside the PG advisory lock.
      const turnA = runtimeA.handleTurn(owner, { text: 'First turn from replica A' });
      await replicaAEntered;

      // Launch Replica B turn concurrently on a separate PG pool and wait briefly to ensure it blocks.
      const turnB = runtimeB.handleTurn(owner, { text: 'Second turn from replica B' });
      await new Promise((r) => setTimeout(r, 80));
      assert.deepEqual(timeline, ['A:enter'], 'replica B must block on pg_advisory_lock while replica A holds lock');

      // Release Replica A and verify strict FIFO serial completion without interleaving.
      releaseReplicaA();
      await Promise.all([turnA, turnB]);

      assert.deepEqual(timeline, ['A:enter', 'A:exit', 'B:enter', 'B:exit']);
      const allMessages = await storeA.listAllMessages(owner);
      assert.deepEqual(
        allMessages.map((m) => `${m.role}:${m.text}`),
        [
          'user:First turn from replica A',
          'assistant:Reply from replica A',
          'user:Second turn from replica B',
          'assistant:Reply from replica B',
        ],
      );
      assert.equal((await storeA.getProfile(owner)).name, 'Replica-B');

      // Cross-replica auto-compaction lock uses non-blocking pg_try_advisory_lock.
      let resolveCompactionEntered!: () => void;
      const compactionEntered = new Promise<void>((resolve) => {
        resolveCompactionEntered = resolve;
      });
      let releaseCompaction!: () => void;
      const compactionHold = new Promise<void>((resolve) => {
        releaseCompaction = resolve;
      });

      const lockA = storeA.tryWithCompactionLock!(owner, async () => {
        resolveCompactionEntered();
        await compactionHold;
      });
      await compactionEntered;

      let replicaBRan = false;
      const lockBAcquired = await storeB.tryWithCompactionLock!(owner, async () => {
        replicaBRan = true;
      });
      assert.equal(lockBAcquired, false, 'second replica must skip compaction while first replica holds pg_try_advisory_lock');
      assert.equal(replicaBRan, false);

      releaseCompaction();
      assert.equal(await lockA, true);

      const lockBAfterRelease = await storeB.tryWithCompactionLock!(owner, async () => {
        replicaBRan = true;
      });
      assert.equal(lockBAfterRelease, true);
      assert.equal(replicaBRan, true);
    } finally {
      await handleA.pool.end();
      await handleB.pool.end();
    }
  },
);

test(
  'PG set-based purgeAllExpiredArchives cleans >90d records across workspaces, enforces pg_try_advisory_lock re-entrancy, and runs decoupled maintenance timer',
  { skip: !ONLINE_DB_URL },
  async () => {
    await runMigrations({ connectionString: ONLINE_DB_URL });
    const handleA = createDbHandle({ connectionString: ONLINE_DB_URL });
    const handleB = createDbHandle({ connectionString: ONLINE_DB_URL });

    const wsA = randomUUID();
    const wsB = randomUUID();
    const userA = randomUUID();
    const userB = randomUUID();
    const ownerA: PersonalAgentOwner = { workspaceId: wsA, ownerId: userA };
    const ownerB: PersonalAgentOwner = { workspaceId: wsB, ownerId: userB };

    try {
      await handleA.pool.query(
        'INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2),($3,$4,$4)',
        [userA, userA, userB, userB],
      );
      await handleA.pool.query(
        'INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3),($4,$5,$5,$6)',
        [wsA, wsA, userA, wsB, wsB, userB],
      );

      const storeA = createPgPersonalAgentStore(handleA.db);
      const runtimeA = createPersonalAgentRuntime({
        store: storeA,
        sessions: createStubSessions(),
        publicOrigin: 'https://studio.example.com',
        cloudMode: true,
        schedulerSupported: false,
        autoStartArchiveMaintenance: false,
      });

      const nowMs = Date.now();
      const expiredMs = nowMs - 100 * 24 * 60 * 60 * 1000;
      const freshMs = nowMs - 5 * 24 * 60 * 60 * 1000;

      // Tenant A: 2 expired messages (watermark on expired msg2) + 1 fresh message
      const aOld1 = await storeA.appendMessage(ownerA, {
        role: 'user',
        text: 'Tenant A expired 1',
        source: { kind: 'web' },
        createdAt: new Date(expiredMs).toISOString(),
      });
      const aOld2 = await storeA.appendMessage(ownerA, {
        role: 'assistant',
        text: 'Tenant A expired 2',
        source: { kind: 'web' },
        createdAt: new Date(expiredMs + 1000).toISOString(),
      });
      const aFresh = await storeA.appendMessage(ownerA, {
        role: 'user',
        text: 'Tenant A recent',
        source: { kind: 'web' },
        createdAt: new Date(freshMs).toISOString(),
      });
      await storeA.updateProfile(ownerA, {
        compactedThroughMessageId: aOld2.id,
        compactedMessageCount: 2,
      });

      // Tenant B: 1 expired message + 1 fresh message (watermark on surviving fresh msg)
      const bOld = await storeA.appendMessage(ownerB, {
        role: 'user',
        text: 'Tenant B expired',
        source: { kind: 'web' },
        createdAt: new Date(expiredMs).toISOString(),
      });
      const bFresh = await storeA.appendMessage(ownerB, {
        role: 'assistant',
        text: 'Tenant B surviving watermark',
        source: { kind: 'web' },
        createdAt: new Date(freshMs).toISOString(),
      });
      await storeA.updateProfile(ownerB, {
        compactedThroughMessageId: bFresh.id,
        compactedMessageCount: 2,
      });

      // 1. Lock re-entrancy safety: hold the global archive purge advisory lock externally.
      const [lockKey1, lockKey2] = derivePgAdvisoryLockKeys('pa:archive-ttl-purge', 'global');
      const blockerClient = await handleB.pool.connect();
      try {
        const held = await blockerClient.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
          [lockKey1, lockKey2],
        );
        assert.equal(held.rows[0]?.acquired, true);

        const skipped = await runtimeA.purgeAllExpiredArchives(90);
        assert.equal(skipped.acquired, false);
        assert.equal(skipped.purgedCount, 0);
        assert.equal(skipped.affectedOwners, 0);
        assert.ok(await storeA.getMessageById(ownerA, aOld1.id), 'blocked run must not delete messages');
      } finally {
        await blockerClient.query('SELECT pg_advisory_unlock($1::int4, $2::int4)', [lockKey1, lockKey2]);
        blockerClient.release();
      }

      // 2. Run real set-based cross-workspace purge via internal-token HTTP route.
      const app = createPersonalAgentRoutes({
        runtime: runtimeA,
        auth: async (_c, next) => next(),
        internalMaintenanceToken: 'pg-maint-secret-token-12345',
      });
      const unauthRes = await app.request('/archive/purge', { method: 'POST', body: '{}' });
      assert.equal(unauthRes.status, 401);

      const purgeRes = await app.request('/archive/purge', {
        method: 'POST',
        headers: {
          'x-internal-token': 'pg-maint-secret-token-12345',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ retentionDays: 90 }),
      });
      assert.equal(purgeRes.status, 200);
      const body = (await purgeRes.json()) as {
        acquired: boolean;
        purgedCount: number;
        affectedOwners: number;
        retentionDays: number;
      };
      assert.equal(body.acquired, true);
      assert.equal(body.purgedCount, 3);
      assert.equal(body.affectedOwners, 2);
      assert.equal(body.retentionDays, 90);

      // Verify soft deletion & survival across both workspaces.
      assert.equal(await storeA.getMessageById(ownerA, aOld1.id), null);
      assert.equal(await storeA.getMessageById(ownerA, aOld2.id), null);
      assert.ok(await storeA.getMessageById(ownerA, aFresh.id));
      assert.equal(await storeA.getMessageById(ownerB, bOld.id), null);
      assert.ok(await storeA.getMessageById(ownerB, bFresh.id));

      // Verify set-based watermark repair for both owners.
      const profileA = await storeA.getProfile(ownerA);
      assert.equal(profileA.compactedThroughMessageId, null);
      assert.equal(profileA.compactedMessageCount, 0);

      const profileB = await storeA.getProfile(ownerB);
      assert.equal(profileB.compactedThroughMessageId, bFresh.id);
      assert.equal(profileB.compactedMessageCount, 1);

      // Verify set-based audit events written for both affected owners.
      const auditsA = await storeA.listAuditLogs(ownerA, 10);
      assert.ok(auditsA.some((e) => e.action === 'archive.ttl_purge' && e.detail?.purgedCount === 2));
      const auditsB = await storeA.listAuditLogs(ownerB, 10);
      assert.ok(auditsB.some((e) => e.action === 'archive.ttl_purge' && e.detail?.purgedCount === 1));

      // 3. Verify decoupled low-frequency maintenance timer works in cloudMode even when user scheduler is disabled, and stops cleanly.
      const timerOld = await storeA.appendMessage(ownerA, {
        role: 'user',
        text: 'Expired message cleaned by maintenance timer',
        source: { kind: 'web' },
        createdAt: new Date(expiredMs).toISOString(),
      });
      assert.equal(runtimeA.isSchedulerRunning(), false);
      assert.equal(runtimeA.isArchiveMaintenanceRunning(), false);

      runtimeA.startArchiveMaintenance(100);
      assert.equal(runtimeA.isArchiveMaintenanceRunning(), true);
      assert.equal(runtimeA.isSchedulerRunning(), false);

      const deadline = Date.now() + 2000;
      while (Date.now() < deadline) {
        if ((await storeA.getMessageById(ownerA, timerOld.id)) === null) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(await storeA.getMessageById(ownerA, timerOld.id), null);

      runtimeA.stop();
      assert.equal(runtimeA.isArchiveMaintenanceRunning(), false);
    } finally {
      await handleA.pool.end();
      await handleB.pool.end();
    }
  },
);

test('computePgLockRetryDelayMs returns bounded jittered backoff', () => {
  assert.equal(computePgLockRetryDelayMs(0, 15, 100, () => 0), 15);
  assert.equal(computePgLockRetryDelayMs(0, 15, 100, () => 1), 15);
  assert.equal(computePgLockRetryDelayMs(2, 15, 100, () => 0), 15);
  assert.equal(computePgLockRetryDelayMs(2, 15, 100, () => 1), 34);
  assert.equal(computePgLockRetryDelayMs(20, 15, 100, () => 1), 100);
});

test(
  'PG advisory locks avoid pool starvation on max:3 pool with 6+ concurrent owners, preserve strict FIFO per owner, and release clients while waiting or timing out',
  { skip: !ONLINE_DB_URL },
  async () => {
    await runMigrations({ connectionString: ONLINE_DB_URL });
    const smallHandle = createDbHandle({
      connectionString: ONLINE_DB_URL,
      max: 3,
      connectionTimeoutMs: 2_000,
    });
    const blockerHandle = createDbHandle({
      connectionString: ONLINE_DB_URL,
      max: 2,
      connectionTimeoutMs: 2_000,
    });

    const owners: PersonalAgentOwner[] = [];
    for (let i = 0; i < 6; i += 1) {
      owners.push({ workspaceId: randomUUID(), ownerId: randomUUID() });
    }

    try {
      for (const owner of owners) {
        await smallHandle.pool.query(
          'INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)',
          [owner.ownerId, owner.ownerId],
        );
        await smallHandle.pool.query(
          'INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3)',
          [owner.workspaceId, owner.workspaceId, owner.ownerId],
        );
      }

      const store = createPgPersonalAgentStore(smallHandle.db, {
        lockOptions: { waitMs: 5_000, retryMinMs: 10, retryMaxMs: 30 },
      });

      // 1. Six distinct owners plus four serialized calls on owner[0] (9 concurrent lock requests)
      //    all execute real DB reads/writes inside the lock on a max:3 pool with 0 timeouts/deadlocks.
      const sameOwnerTimeline: string[] = [];
      const tasks: Promise<void>[] = [];

      for (let seq = 1; seq <= 4; seq += 1) {
        tasks.push(store.withOwnerLock!(owners[0]!, async () => {
          sameOwnerTimeline.push(`same:${seq}:enter`);
          await store.getProfile(owners[0]!);
          await new Promise((r) => setTimeout(r, 35));
          await store.updateProfile(owners[0]!, { name: `Owner0-Seq${seq}` });
          sameOwnerTimeline.push(`same:${seq}:exit`);
        }));
      }

      for (let i = 1; i < owners.length; i += 1) {
        const owner = owners[i]!;
        tasks.push(store.withOwnerLock!(owner, async () => {
          await store.getProfile(owner);
          await new Promise((r) => setTimeout(r, 45));
          await store.updateProfile(owner, { name: `Owner${i}-Done` });
        }));
      }

      // Concurrent non-blocking compaction probe must never deadlock the max:3 pool.
      tasks.push(store.tryWithCompactionLock!(owners[1]!, async () => {
        await store.getProfile(owners[1]!);
      }).then(() => undefined));

      await Promise.all(tasks);

      assert.deepEqual(sameOwnerTimeline, [
        'same:1:enter', 'same:1:exit',
        'same:2:enter', 'same:2:exit',
        'same:3:enter', 'same:3:exit',
        'same:4:enter', 'same:4:exit',
      ]);
      assert.equal((await store.getProfile(owners[0]!)).name, 'Owner0-Seq4');
      for (let i = 1; i < owners.length; i += 1) {
        assert.equal((await store.getProfile(owners[i]!)).name, `Owner${i}-Done`);
      }

      // 2. While waiting on a cross-replica advisory lock, waiter pool releases its client
      //    between pg_try_advisory_lock probes instead of occupying a pooled connection.
      const contendedOwner = owners[2]!;
      const [lockKey1, lockKey2] = derivePgAdvisoryLockKeys(
        'pa:owner-turn',
        `${contendedOwner.workspaceId}::${contendedOwner.ownerId}`,
      );
      const blockerClient = await blockerHandle.pool.connect();
      try {
        const held = await blockerClient.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
          [lockKey1, lockKey2],
        );
        assert.equal(held.rows[0]?.acquired, true);

        const timeoutStore = createPgPersonalAgentStore(smallHandle.db, {
          lockOptions: { waitMs: 120, retryMinMs: 25, retryMaxMs: 35 },
        });
        const waitPromise = timeoutStore.withOwnerLock!(contendedOwner, async () => {
          assert.fail('must not enter lock while held by blocker replica');
        });

        // While waiter is sleeping between retries, all clients remain idle and queries still succeed.
        await new Promise((r) => setTimeout(r, 40));
        const busyClients = smallHandle.pool.totalCount - smallHandle.pool.idleCount;
        assert.equal(busyClients, 0, 'waiting advisory lock must not hold a pooled client');
        const profileDuringWait = await store.getProfile(owners[3]!);
        assert.equal(profileDuringWait.name, 'Owner3-Done');

        await assert.rejects(
          () => waitPromise,
          (err: unknown) => err instanceof Error && (err as { code?: string }).code === 'PROCESS_LOCK_TIMEOUT',
        );
      } finally {
        await blockerClient.query('SELECT pg_advisory_unlock($1::int4, $2::int4)', [lockKey1, lockKey2]);
        blockerClient.release();
      }

      // Verify no advisory lock leaked on the small pool after completion & timeout.
      const leakedLocks = await blockerHandle.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM pg_locks
         WHERE locktype = 'advisory'
           AND classid = $1::int4
           AND objid = $2::int4`,
        [lockKey1, lockKey2],
      );
      assert.equal(Number(leakedLocks.rows[0]?.count ?? 0), 0);
      assert.equal(smallHandle.pool.totalCount - smallHandle.pool.idleCount, 0);
    } finally {
      await smallHandle.pool.end();
      await blockerHandle.pool.end();
    }
  },
);
