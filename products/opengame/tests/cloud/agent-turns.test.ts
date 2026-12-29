import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { StoredPilotGrant } from '../../src/contracts/pilot-turns.ts';
import { createPgPilotTurnStores, findActiveMotionAgentTurn, turnHolderValue } from '../../src/services/agent-turns.ts';

const devConfig = { PILOT_GRANT_ENCRYPTION_KEY: undefined, AUTH_MODE: 'dev', ALLOW_INSECURE_DEV_AUTH: false, NODE_ENV: 'test' } as const;
const keyConfig = { ...devConfig, AUTH_MODE: 'oidc', NODE_ENV: 'production', PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32) } as const;

const storedGrant = (id: string): StoredPilotGrant => ({
  requestId: `request-${id}`,
  sessionKey: 'session-1',
  savedAt: 1,
  grant: { id, token: `amr-grant-${id.padEnd(43, 'x')}`, actor: 'actor-1', workspace: 'workspace-1', expires: '9999-01-01T00:00:00Z' },
});

test('production refuses to keep cloud turns in PostgreSQL without a grant encryption key', () => {
  assert.throws(
    () => createPgPilotTurnStores({} as never, { ...keyConfig, PILOT_GRANT_ENCRYPTION_KEY: undefined }),
    /PILOT_GRANT_ENCRYPTION_KEY is required/,
  );
  assert.doesNotThrow(() => createPgPilotTurnStores({} as never, devConfig), 'development authentication falls back to a local key');
});

test('turnHolderValue encodes per-turn fencing tokens and rejects "#" in process holder names', () => {
  assert.equal(turnHolderValue('pod-a:12:xyz'), 'pod-a:12:xyz');
  assert.equal(turnHolderValue('pod-a:12:xyz', ''), 'pod-a:12:xyz');
  assert.equal(turnHolderValue('pod-a:12:xyz', '42'), 'pod-a:12:xyz#42');
  assert.throws(
    () => createPgPilotTurnStores({} as never, devConfig, { holder: 'pod-a#bad' }),
    /must not contain "#"/,
  );
});

test('PostgreSQL turn store: one replica holds a turn, another takes it over only after its heartbeat goes stale, and grants stay sealed',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const other = { workspaceId: owner.workspaceId, userId: randomUUID() };
    const { pool } = handle;
    try {
      for (const user of [owner.userId, other.userId]) {
        await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [user, user]);
      }
      await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const replicaA = createPgPilotTurnStores(handle.db, keyConfig, { holder: 'replica-a' });
      const replicaB = createPgPilotTurnStores(handle.db, keyConfig, { holder: 'replica-b' });
      const a = replicaA.forOwner(owner);
      const b = replicaB.forOwner(owner);
      const detached = async () => (await replicaB.listDetached()).filter(item => item.workspaceId === owner.workspaceId);
      const row = async (chatId: string) =>
        (await pool.query('SELECT holder, grant_id, grant_sealed FROM agent_turns WHERE workspace_id = $1 AND user_id = $2 AND chat_id = $3',
          [owner.workspaceId, owner.userId, chatId])).rows[0] as { holder: string | null; grant_id: string | null; grant_sealed: string | null } | undefined;

      // Holding.
      assert.equal(await a.hold('chat-1'), true);
      assert.equal(await a.hold('chat-1'), true, 'the holder renews its own hold');
      assert.equal(await b.hold('chat-1'), false, 'a live hold is not taken over');
      assert.equal(await b.heldElsewhere('chat-1'), true);
      assert.equal(await a.heldElsewhere('chat-1'), false);
      await b.release('chat-1');
      assert.equal((await row('chat-1'))?.holder, 'replica-a', 'releasing leaves a hold another replica has');

      // Grants: sealed at rest, bound to the person and conversation, removed only when they still match.
      assert.equal(await b.saveGrant('chat-1', storedGrant('grant-x')), false, 'only the holder keeps a grant');
      assert.equal(await a.saveGrant('chat-1', storedGrant('grant-1')), true);
      const sealed = (await row('chat-1'))?.grant_sealed ?? '';
      assert.ok(sealed && !sealed.includes('amr-grant-'), 'the bearer token is not stored in the clear');
      assert.deepEqual(await b.readGrant('chat-1'), storedGrant('grant-1'), 'every replica reads the grant');
      assert.equal(await replicaB.forOwner(other).readGrant('chat-1'), null, 'another person cannot read it');
      await pool.query('UPDATE agent_turns SET user_id = $1 WHERE workspace_id = $2 AND user_id = $3', [other.userId, owner.workspaceId, owner.userId]);
      await assert.rejects(replicaB.forOwner(other).readGrant('chat-1'), /PILOT_GRANT_UNREADABLE/, 'a sealed grant moved to another person does not open');
      await pool.query('UPDATE agent_turns SET user_id = $1 WHERE workspace_id = $2 AND user_id = $3', [owner.userId, owner.workspaceId, other.userId]);
      const otherKey = createPgPilotTurnStores(handle.db, { ...keyConfig, PILOT_GRANT_ENCRYPTION_KEY: 'z'.repeat(32) }).forOwner(owner);
      await assert.rejects(otherKey.readGrant('chat-1'), /PILOT_GRANT_UNREADABLE/, 'a grant sealed with another key is reported, not read as missing');
      assert.deepEqual(await a.listGrants(), ['chat-1']);
      assert.deepEqual(await detached(), [], 'a held turn is not detached');

      // A replica that stops heartbeating loses the turn.
      await pool.query(`UPDATE agent_turns SET heartbeat_at = now() - interval '1 minute' WHERE chat_id = 'chat-1' AND workspace_id = $1`, [owner.workspaceId]);
      assert.equal(await b.heldElsewhere('chat-1'), false);
      assert.deepEqual(await detached(), [owner], 'a turn with a grant and a stale heartbeat is detached');
      assert.equal(await b.hold('chat-1'), true, 'a stale hold is taken over');
      assert.equal(await a.hold('chat-1'), false, 'the replica that lost it cannot renew it');
      assert.equal(await a.heldElsewhere('chat-1'), true);

      // Ending the turn removes the row.
      await b.removeGrant('chat-1', 'grant-0');
      assert.equal((await row('chat-1'))?.grant_id, 'grant-1', 'a grant that is not the one named is kept');
      await b.removeGrant('chat-1', 'grant-1');
      assert.equal(await b.readGrant('chat-1'), null);
      await b.release('chat-1');
      assert.equal(await row('chat-1'), undefined, 'nothing is left once no replica holds the turn and no grant is kept');

      // A process that stopped between taking a hold and saving a grant leaves a row the scan removes.
      assert.equal(await a.hold('chat-3'), true);
      await pool.query(`UPDATE agent_turns SET heartbeat_at = now() - interval '1 minute' WHERE chat_id = 'chat-3' AND workspace_id = $1`, [owner.workspaceId]);
      await replicaB.listDetached();
      assert.equal(await row('chat-3'), undefined);

      // A grant saved by a turn no replica holds any more is detached.
      assert.equal(await a.hold('chat-2'), true);
      assert.equal(await a.saveGrant('chat-2', storedGrant('grant-2')), true);
      await a.release('chat-2');
      assert.deepEqual(await detached(), [owner]);
      assert.equal(await a.hold('chat-2'), true);
      assert.deepEqual(await detached(), []);

      // Per-turn fencing tokens isolate concurrent or stale turn instances even on the same replica.
      assert.equal(await a.hold('chat-4', '1'), true);
      assert.equal((await row('chat-4'))?.holder, 'replica-a#1');
      assert.equal(await a.hold('chat-4', '1'), true, 'the active turn token renews its own hold');
      assert.equal(await a.hold('chat-4', '2'), false, 'a different turn token on the same replica cannot overwrite a live hold');
      assert.equal(await a.heldElsewhere('chat-4'), false, 'process-level check treats replica-a#1 as owned by replica-a');
      assert.equal(await a.heldElsewhere('chat-4', '1'), false);
      assert.equal(await a.heldElsewhere('chat-4', '2'), true, 'token-level check sees replica-a#1 as held elsewhere');
      assert.equal(await b.heldElsewhere('chat-4'), true);
      assert.equal(await a.saveGrant('chat-4', storedGrant('grant-stale'), '2'), false, 'a stale token cannot overwrite the grant');
      assert.equal(await a.saveGrant('chat-4', storedGrant('grant-4'), '1'), true);
      await a.release('chat-4', '2');
      assert.equal((await row('chat-4'))?.holder, 'replica-a#1', 'releasing a stale token leaves the active turn hold intact');
      await a.release('chat-4');
      assert.equal((await row('chat-4'))?.holder, null, 'process-wide release on shutdown detaches any token of this replica');
      await a.removeGrant('chat-4', 'grant-4');
      assert.equal(await row('chat-4'), undefined);
    } finally {
      try {
        await pool.query('DELETE FROM workspaces WHERE id = $1', [owner.workspaceId]);
        await pool.query('DELETE FROM users WHERE id = ANY($1)', [[owner.userId, other.userId]]);
      } finally {
        await handle.close();
      }
    }
  });

test('PostgreSQL soft lock: findActiveMotionAgentTurn tracks live holds, stale heartbeats, detached grant TTL, terminal states, and first-turn attachments',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const projectId = randomUUID();
    const { pool } = handle;
    try {
      await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const replica = createPgPilotTurnStores(handle.db, keyConfig, { holder: 'replica-soft-lock' }).forOwner(owner);

      // 1. Live hold + running chat referencing motion-project artifact -> locked.
      await pool.query(
        'INSERT INTO agent_chats(workspace_id,user_id,chat_id,version,data) VALUES($1,$2,$3,1,$4::jsonb)',
        [owner.workspaceId, owner.userId, 'chat-artifact', JSON.stringify({
          state: 'running',
          artifacts: [{ kind: 'motion-project', projectId }],
        })],
      );
      assert.equal(await replica.hold('chat-artifact'), true);
      assert.deepEqual(
        await findActiveMotionAgentTurn(handle.db, owner.workspaceId, projectId),
        { chatId: 'chat-artifact', state: 'running' },
      );
      assert.equal(await findActiveMotionAgentTurn(handle.db, owner.workspaceId, randomUUID()), null);

      // 2. Stale heartbeat without detached grant -> unlocked.
      await pool.query(
        `UPDATE agent_turns SET heartbeat_at = now() - interval '2 minutes' WHERE workspace_id = $1 AND chat_id = 'chat-artifact'`,
        [owner.workspaceId],
      );
      assert.equal(await findActiveMotionAgentTurn(handle.db, owner.workspaceId, projectId), null);

      // 3. Detached grant within TTL -> locked; past 30m TTL -> unlocked.
      assert.equal(await replica.hold('chat-artifact'), true);
      assert.equal(await replica.saveGrant('chat-artifact', storedGrant('grant-lock')), true);
      await replica.release('chat-artifact');
      assert.deepEqual(
        await findActiveMotionAgentTurn(handle.db, owner.workspaceId, projectId),
        { chatId: 'chat-artifact', state: 'running' },
      );
      await pool.query(
        `UPDATE agent_turns SET updated_at = now() - interval '35 minutes' WHERE workspace_id = $1 AND chat_id = 'chat-artifact'`,
        [owner.workspaceId],
      );
      assert.equal(await findActiveMotionAgentTurn(handle.db, owner.workspaceId, projectId), null);

      // 4. Terminal chat state (`idle`) unlocks immediately even while hold is fresh.
      assert.equal(await replica.hold('chat-artifact'), true);
      await pool.query(
        `UPDATE agent_chats SET data = $3::jsonb WHERE workspace_id = $1 AND chat_id = $2`,
        [owner.workspaceId, 'chat-artifact', JSON.stringify({
          state: 'idle',
          artifacts: [{ kind: 'motion-project', projectId }],
        })],
      );
      assert.equal(await findActiveMotionAgentTurn(handle.db, owner.workspaceId, projectId), null);
      await replica.removeGrant('chat-artifact', 'grant-lock');
      await replica.release('chat-artifact');

      // 5. First-turn attachment fallback finds latest user message even after >10 non-user messages.
      await pool.query(
        'INSERT INTO agent_chats(workspace_id,user_id,chat_id,version,data) VALUES($1,$2,$3,1,$4::jsonb)',
        [owner.workspaceId, owner.userId, 'chat-attach', JSON.stringify({ state: 'running', artifacts: [] })],
      );
      await pool.query(
        'INSERT INTO agent_chat_messages(workspace_id,user_id,chat_id,message_id,position,data) VALUES($1,$2,$3,$4,0,$5::jsonb)',
        [owner.workspaceId, owner.userId, 'chat-attach', 'msg-user', JSON.stringify({
          role: 'user',
          attachments: [{ kind: 'motion-project', id: projectId }],
        })],
      );
      for (let i = 1; i <= 12; i += 1) {
        await pool.query(
          'INSERT INTO agent_chat_messages(workspace_id,user_id,chat_id,message_id,position,data) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
          [owner.workspaceId, owner.userId, 'chat-attach', `msg-tool-${i}`, i, JSON.stringify({ role: 'assistant', text: `step ${i}` })],
        );
      }
      assert.equal(await replica.hold('chat-attach'), true);
      assert.deepEqual(
        await findActiveMotionAgentTurn(handle.db, owner.workspaceId, projectId),
        { chatId: 'chat-attach', state: 'running' },
      );
    } finally {
      try {
        await pool.query('DELETE FROM workspaces WHERE id = $1', [owner.workspaceId]);
        await pool.query('DELETE FROM users WHERE id = $1', [owner.userId]);
      } finally {
        await handle.close();
      }
    }
  });
