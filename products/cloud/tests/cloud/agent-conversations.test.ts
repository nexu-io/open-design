import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CHAT_SAVE_CONFLICT, CHAT_TURN_HELD_ELSEWHERE, type StoredChat } from '../../src/contracts/agent-conversations.ts';
import { createPgConversationStores, findMotionProjectChat } from '../../src/services/agent-conversations.ts';
import { createPgPilotTurnStores } from '../../src/services/agent-turns.ts';
import type { SuperAgentPilotFailure } from '../../shared/super-agent.ts';

const devConfig = { PILOT_GRANT_ENCRYPTION_KEY: undefined, AUTH_MODE: 'dev', ALLOW_INSECURE_DEV_AUTH: false, NODE_ENV: 'test' } as const;

const message = (id: string, text: string) => ({ id, role: 'assistant', text, createdAt: 1 });
const chatWith = (id: string, title: string, messages: StoredChat['messages']): StoredChat =>
  ({ id, title, state: 'idle', artifacts: [], createdAt: 1, updatedAt: 1, messages });

test('PostgreSQL conversation store: saves write only changed messages, versions stop lost updates, and a lost turn cannot save',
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
      const a = createPgConversationStores(handle.db, { holder: 'replica-a' }).forOwner(owner);
      const b = createPgConversationStores(handle.db, { holder: 'replica-b' }).forOwner(owner);
      const messageRows = async (chatId: string) =>
        (await pool.query(
          'SELECT message_id, position, updated_at FROM agent_chat_messages WHERE workspace_id = $1 AND user_id = $2 AND chat_id = $3 ORDER BY position',
          [owner.workspaceId, owner.userId, chatId],
        )).rows as { message_id: string; position: number; updated_at: Date }[];

      const turnsA = createPgPilotTurnStores(handle.db, devConfig, { holder: 'replica-a' }).forOwner(owner);
      const turnsB = createPgPilotTurnStores(handle.db, devConfig, { holder: 'replica-b' }).forOwner(owner);

      // Creating, reading and listing.
      const userTurn = {
        ...message('m-1', 'Make a 10-second animation'), role: 'user',
        contextTags: [
          { kind: 'param', optionKey: 'motionDuration', source: 'default', label: '15s' },
          { kind: 'param', optionKey: 'motionFps', source: 'explicit', label: '30fps' },
        ],
      };
      const created = chatWith('chat-1', 'First', [userTurn, message('m-2', 'there')]);
      const v1 = await a.chats.save(created, { version: null });
      assert.equal(v1, 1);
      await assert.rejects(b.chats.save(created, { version: null }), { message: CHAT_SAVE_CONFLICT }, 'a conversation is created once');
      const read = await b.chats.read('chat-1');
      assert.deepEqual(read, { chat: created, version: 1 });
      assert.equal(await b.chats.read('chat-missing'), null);
      assert.deepEqual((await a.chats.list()).map(item => item.chat.id), ['chat-1']);
      assert.deepEqual(await createPgConversationStores(handle.db).forOwner(other).chats.list(), [], 'another person sees none of them');

      // A streamed reply rewrites only its own message.
      assert.equal(await turnsA.hold('chat-1'), true);
      const [first] = await messageRows('chat-1');
      await new Promise(resolve => setTimeout(resolve, 20));
      const streaming = chatWith('chat-1', 'First', [userTurn, message('m-2', 'there, more')]);
      const v2 = await a.chats.save(streaming, { version: v1, turn: true });
      assert.equal(v2, 2);
      const afterStream = await messageRows('chat-1');
      assert.equal(afterStream[0].updated_at.getTime(), first.updated_at.getTime(), 'an unchanged message is not written again');
      assert.ok(afterStream[1].updated_at.getTime() > first.updated_at.getTime());

      // Another replica renames the conversation and presents an artifact; the turn's save over the older version
      // is refused, and saving what it read since keeps both changes.
      const renamed = (await b.chats.read('chat-1'))!;
      const v3 = await b.chats.save({
        ...renamed.chat, title: 'Renamed', messages: [...renamed.chat.messages, message('presentation:x', '')],
      }, { version: renamed.version });
      await assert.rejects(a.chats.save({ ...streaming, state: 'running' }, { version: v2, turn: true }), { message: CHAT_SAVE_CONFLICT });
      const latest = (await a.chats.read('chat-1'))!;
      assert.equal(latest.version, v3);
      const v4 = await a.chats.save({ ...latest.chat, state: 'running' }, { version: latest.version, turn: true });
      assert.deepEqual((await b.chats.read('chat-1'))!.chat.messages.map(item => item.id), ['m-1', 'm-2', 'presentation:x']);
      assert.equal((await b.chats.read('chat-1'))!.chat.title, 'Renamed');

      // Dropping the oldest message and adding one moves no other message and rewrites none.
      const beforeTrim = await messageRows('chat-1');
      await new Promise(resolve => setTimeout(resolve, 20));
      const v5 = await a.chats.save(
        chatWith('chat-1', 'Renamed', [message('m-2', 'there, more'), message('presentation:x', ''), message('m-3', 'done')]),
        { version: v4, turn: true },
      );
      const afterTrim = await messageRows('chat-1');
      assert.deepEqual(afterTrim.map(row => row.message_id), ['m-2', 'presentation:x', 'm-3']);
      for (const id of ['m-2', 'presentation:x']) {
        const was = beforeTrim.find(row => row.message_id === id)!;
        const now = afterTrim.find(row => row.message_id === id)!;
        assert.equal(now.position, was.position, `${id} keeps its position`);
        assert.equal(now.updated_at.getTime(), was.updated_at.getTime(), `${id} is not written again`);
      }

      // A process that does not remember the conversation's messages still removes one its save does not have.
      const c = createPgConversationStores(handle.db, { holder: 'replica-a' }).forOwner(owner);
      const v6 = await c.chats.save(
        chatWith('chat-1', 'Renamed', [message('presentation:x', ''), message('m-3', 'done')]),
        { version: v5, turn: true },
      );
      assert.deepEqual((await b.chats.read('chat-1'))!.chat.messages.map(item => item.id), ['presentation:x', 'm-3']);

      // Only the process holding the turn saves it: not while another holds it, nor after that one let it go.
      assert.equal(await turnsA.hold('chat-1'), true);
      await pool.query("UPDATE agent_turns SET heartbeat_at = now() - interval '1 hour' WHERE chat_id = 'chat-1' AND user_id = $1", [owner.userId]);
      assert.equal(await turnsB.hold('chat-1'), true, 'replica B takes over the stale hold');
      const current = (await a.chats.read('chat-1'))!;
      assert.equal(current.version, v6);
      await assert.rejects(a.chats.save({ ...current.chat, state: 'failed' }, { version: current.version, turn: true }), { message: CHAT_TURN_HELD_ELSEWHERE });
      await turnsB.release('chat-1');
      await assert.rejects(a.chats.save({ ...current.chat, state: 'failed' }, { version: current.version, turn: true }), { message: CHAT_TURN_HELD_ELSEWHERE },
        'a process that lost the turn cannot save it after the new holder let it go');
      assert.equal((await b.chats.read('chat-1'))!.chat.state, 'idle', 'nothing was saved');
      const saved = await a.chats.save({ ...current.chat, title: 'Not a turn' }, { version: current.version });
      assert.equal(saved, current.version + 1, 'a save outside a turn is not fenced');

      // A turn's failure guidance uses the existing conversation data, and is absent on legacy records.
      const legacy = (await b.chats.read('chat-1'))!;
      assert.equal(legacy.chat.pilotFailure, undefined);
      const pilotFailure: SuperAgentPilotFailure = { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' };
      const failedVersion = await a.chats.save({ ...legacy.chat, state: 'failed', pilotFailure }, { version: legacy.version });
      assert.deepEqual((await b.chats.read('chat-1'))!.chat.pilotFailure, pilotFailure);
      await a.chats.save({ ...legacy.chat, state: 'running' }, { version: failedVersion });
      assert.equal((await b.chats.read('chat-1'))!.chat.pilotFailure, undefined);

      // Text jsonb cannot keep is saved as close as it can: U+0000 dropped, half an emoji replaced.
      const halfEmoji = '😀'.slice(0, 1);
      const odd = chatWith('chat-2', `title${halfEmoji}`, [
        message('m-1', `a\u0000b${halfEmoji}`),
        message('m-2', 'kept as typed: \\u0000 and \\ud83d'),
      ]);
      const oddVersion = await a.chats.save(odd, { version: null });
      const oddRead = (await b.chats.read('chat-2'))!.chat;
      assert.equal(oddRead.title, 'title\ufffd');
      assert.deepEqual(oddRead.messages.map(item => item.text), ['ab\ufffd', 'kept as typed: \\u0000 and \\ud83d']);
      const oddRows = await messageRows('chat-2');
      await new Promise(resolve => setTimeout(resolve, 20));
      await a.chats.save(odd, { version: oddVersion });
      assert.deepEqual((await messageRows('chat-2')).map(row => row.updated_at.getTime()), oddRows.map(row => row.updated_at.getTime()),
        'saving the same messages again writes none of them');
      // A message ID from an Agent is any text: one too long or not storable as a key still saves, under a hashed key.
      const longId = `tool:${'x'.repeat(400)}`;
      const oddIds = chatWith('chat-3', 'Odd IDs', [message(longId, 'long'), message('tool:a\u0000b', 'nul'), message('m-1', 'plain')]);
      await a.chats.save(oddIds, { version: null });
      const oddIdsRead = (await b.chats.read('chat-3'))!;
      assert.deepEqual(oddIdsRead.chat.messages.map(item => item.id), [longId, 'tool:ab', 'm-1']);
      const oddIdRows = await messageRows('chat-3');
      assert.equal(oddIdRows.length, 3);
      assert.deepEqual(oddIdRows.slice(1).map(row => row.message_id), ['tool:ab', 'm-1'], 'a plain ID is keyed by the text kept of it');
      assert.ok(oddIdRows[0].message_id.startsWith('#') && oddIdRows[0].message_id.length <= 300, 'a long ID is keyed by its hash');
      await new Promise(resolve => setTimeout(resolve, 20));
      await b.chats.save({ ...oddIdsRead.chat, title: 'Renamed' }, { version: oddIdsRead.version });
      assert.deepEqual((await messageRows('chat-3')).map(row => [row.message_id, row.updated_at.getTime()]),
        oddIdRows.map(row => [row.message_id, row.updated_at.getTime()]), 'the IDs read back keep their keys');
      await b.chats.remove('chat-3');
      await a.preferences.update(() => ({ note: `x\u0000${halfEmoji}` }));
      assert.deepEqual(await b.preferences.read(), { note: 'x\ufffd' });
      await a.uploads.save({ id: 'u-odd', name: `file${halfEmoji}\u0000.png` });
      assert.deepEqual(await b.uploads.read('u-odd'), { id: 'u-odd', name: 'file\ufffd.png' });
      await pool.query('DELETE FROM agent_preferences WHERE workspace_id = $1 AND user_id = $2', [owner.workspaceId, owner.userId]);
      await b.chats.remove('chat-2');

      // A member can resume a project from a historical artifact or a newer project binding.
      const projectId = randomUUID();
      const motion = { kind: 'motion-project', projectId };
      await a.chats.save({
        ...chatWith('film', 'Movie', [{ ...message('u1', 'Edit this'), role: 'user' }]), artifacts: [motion],
      }, { version: null });
      await a.chats.save({ ...chatWith('empty', 'Empty', []), artifacts: [motion] }, { version: null });
      assert.equal(await findMotionProjectChat(handle.db, owner, projectId), 'film');
      assert.equal(await findMotionProjectChat(handle.db, other, projectId), null);
      assert.equal(await findMotionProjectChat(handle.db, { ...owner, workspaceId: randomUUID() }, projectId), null);
      await b.chats.remove('film');
      assert.equal(await findMotionProjectChat(handle.db, owner, projectId), 'empty');
      await b.chats.remove('empty');
      assert.equal(await findMotionProjectChat(handle.db, owner, projectId), null);
      await a.chats.save(chatWith('mounted', 'Mounted', []), { version: null });
      await pool.query(
        "INSERT INTO agent_chat_projects(workspace_id,user_id,chat_id,studio,project_id,access) VALUES($1,$2,'mounted','motion',$3,'rw')",
        [owner.workspaceId, owner.userId, projectId],
      );
      assert.equal(await findMotionProjectChat(handle.db, owner, projectId), 'mounted');
      await b.chats.remove('mounted');

      // listForSummary() omits heavy tool and reasoning rows at the SQL layer while preserving user/assistant rows (OPEND-6708).
      const mixed = chatWith('chat-summary', 'Summary Test', [
        { id: 'u-1', role: 'user', text: 'build a game', createdAt: 1 },
        { id: 'r-1', role: 'reasoning', text: 'thinking...', createdAt: 2 },
        { id: 't-1', role: 'tool', text: 'tool output', createdAt: 3 },
        { id: 'a-1', role: 'assistant', text: 'ready!', createdAt: 4 },
      ]);
      await a.chats.save(mixed, { version: null });
      const summaryEntry = (await a.chats.listForSummary!()).find(item => item.chat.id === 'chat-summary');
      assert.ok(summaryEntry, 'listForSummary returns the saved conversation');
      assert.deepEqual(summaryEntry.chat.messages.map(item => item.id), ['u-1', 'a-1']);
      const fullEntry = (await a.chats.list()).find(item => item.chat.id === 'chat-summary');
      assert.deepEqual(fullEntry?.chat.messages.map(item => item.id), ['u-1', 'r-1', 't-1', 'a-1']);
      await b.chats.remove('chat-summary');

      // Removing a conversation removes its messages.
      await b.chats.remove('chat-1');
      assert.equal(await a.chats.read('chat-1'), null);
      assert.deepEqual(await messageRows('chat-1'), []);

      // Preferences and upload records.
      assert.equal(await a.preferences.read(), null);
      const seen: unknown[] = [];
      await a.preferences.update(saved => { seen.push(saved); return { paidGenerationPolicy: 'ask' }; });
      await b.preferences.update(saved => { seen.push(saved); return { ...saved, paidGenerationPolicy: 'forbid', cloudModel: 'p/m' }; });
      assert.deepEqual(seen, [null, { paidGenerationPolicy: 'ask' }]);
      assert.deepEqual(await a.preferences.read(), { paidGenerationPolicy: 'forbid', cloudModel: 'p/m' }, 'every replica reads the latest');
      // Replicas changing different preferences at once keep both changes: each update waits for the one before.
      await Promise.all([
        a.preferences.update(saved => ({ ...saved, approvalTimeoutMs: 60_000 })),
        b.preferences.update(saved => ({ ...saved, failFastOnApproval: true })),
      ]);
      assert.deepEqual(await b.preferences.read(), {
        paidGenerationPolicy: 'forbid', cloudModel: 'p/m', approvalTimeoutMs: 60_000, failFastOnApproval: true,
      });
      assert.equal(await a.uploads.read('u-1'), null);
      await a.uploads.save({ id: 'u-1', name: 'a.png', shelf: { projectId: 'p-1', path: 'u-1/a.png' } });
      await b.uploads.save({ id: 'u-1', name: 'a.png', shelf: { projectId: 'p-1', path: 'u-1/a.png' }, assetId: 'asset-1' });
      assert.deepEqual(await a.uploads.read('u-1'), { id: 'u-1', name: 'a.png', shelf: { projectId: 'p-1', path: 'u-1/a.png' }, assetId: 'asset-1' });
      assert.equal(await createPgConversationStores(handle.db).forOwner(other).uploads.read('u-1'), null);
      // A draft upload is bound by one claim only, whichever replica makes it: the other replica is refused and the
      // winner's conversation is left alone.
      await a.uploads.save({ id: 'u-draft', name: 'draft.png' });
      assert.equal(await a.uploads.claimChat('u-draft', 'chat-a'), 'claimed');
      assert.equal(await b.uploads.claimChat('u-draft', 'chat-b'), 'conflict');
      assert.equal(await b.uploads.claimChat('u-draft', 'chat-a'), 'already_claimed_same');
      assert.equal((await b.uploads.read('u-draft'))?.chatId, 'chat-a', 'a refused claim leaves the winner\'s conversation');
      assert.equal(await a.uploads.claimChat('u-missing', 'chat-a'), 'not_found');
      await b.uploads.releaseChat('u-draft', 'chat-b');
      assert.equal((await a.uploads.read('u-draft'))?.chatId, 'chat-a', 'releasing another conversation\'s bind does nothing');
      await b.uploads.releaseChat('u-draft', 'chat-a');
      assert.equal((await a.uploads.read('u-draft'))?.chatId, undefined, 'a released upload is a draft again');
      assert.equal(await b.uploads.claimChat('u-draft', 'chat-b'), 'claimed', 'the next claim binds the released draft');
      assert.equal((await a.uploads.read('u-draft'))?.chatId, 'chat-b');

      // listByChat returns uploads bound to one conversation (case-insensitively) across replicas and isolates owners (OPEND-6386).
      await a.uploads.save({ id: 'u-dir-a', name: 'color.json', relativePath: 'a/color.json', chatId: 'chat-list' });
      await a.uploads.save({ id: 'u-dir-b', name: 'color.json', relativePath: 'b/color.json', chatId: 'chat-list' });
      await a.uploads.save({ id: 'u-dir-other', name: 'color.json', relativePath: 'c/color.json', chatId: 'chat-other' });
      const listedForChat = await b.uploads.listByChat!('CHAT-LIST');
      assert.deepEqual(listedForChat.map(item => item.id).sort(), ['u-dir-a', 'u-dir-b']);
      assert.deepEqual(
        await createPgConversationStores(handle.db).forOwner(other).uploads.listByChat!('chat-list'),
        [],
        'uploads belonging to another owner must not appear in listByChat',
      );
    } finally {
      try {
        await pool.query('DELETE FROM workspaces WHERE id = $1', [owner.workspaceId]);
        await pool.query('DELETE FROM users WHERE id = ANY($1)', [[owner.userId, other.userId]]);
      } finally {
        await handle.close();
      }
    }
  });
