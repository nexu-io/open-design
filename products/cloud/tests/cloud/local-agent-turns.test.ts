import { AssetNamesService } from '../../src/services/asset-names-service.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { createAuthMiddleware, createBrowserSession, createPgAuthStore, type AuthEnv } from '../../src/auth/index.ts';
import { verifyPilotTurnToken } from '../../src/auth/pilot-turn-token.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { createMcpHttpRoutes, InMemoryMcpSessionStore, McpToolDispatcher } from '../../src/mcp/index.ts';
import { mountLocalAgentTurns } from '../../src/routes/local-agent-turns.ts';
import { createPgConversationStores } from '../../src/services/agent-conversations.ts';
import { createPgPilotTurnStores } from '../../src/services/agent-turns.ts';
import { createLocalAgentTurns } from '../../src/services/local-agent-turns.ts';
import { createMcpDomainPorts } from '../../src/entrypoints/api.ts';
import { WorkspaceService } from '../../src/services/workspace-service.ts';
import { ProjectFilesService } from '../../src/services/project-files-service.ts';
import { findActiveMotionAgentTurn } from '../../src/services/agent-turns.ts';
import type { SuperAgentChat } from '../../shared/super-agent.ts';
import { InMemoryStorage } from './worker-media-fixtures.ts';
import { callTool, makeConfig, rpc } from './mcp-pilot-turn.fixture.ts';

test('client-owned turns default off', () => {
  assert.equal(makeConfig().APP_LOCAL_AGENT_ENABLED, false);
});

test('local turns across replicas bind browser sessions, accounts, leases and scoped MCP tokens',
  { skip: !runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL }, async t => {
    const connectionString = runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const { db, pool, close } = createDbHandle({ connectionString });
    const config = { ...makeConfig(), APP_LOCAL_AGENT_ENABLED: true, PILOT_GRANT_ENCRYPTION_KEY: 'a'.repeat(32) };
    const store = createPgAuthStore(db);
    const workspaceId = randomUUID();
    const otherWorkspace = randomUUID();
    const a = { userId: randomUUID(), workspaceId };
    const b = { userId: randomUUID(), workspaceId };
    const chatId = randomUUID();
    const pending = { requestId: randomUUID(), engine: 'codex', prompt: 'Write index.html' };
    const base = '/cloud-api/super-agent/chats/' + chatId + '/local-turns';
    const storage = new InMemoryStorage();
    const files = new ProjectFilesService({ db, storage, historyCoalesceWindowMs: 0 });
    const workspace = new WorkspaceService({ db, storage, files });
    const ports = createMcpDomainPorts({
      db, storage, config, files, workspace, authStore: store, runtimeRoot: process.cwd(),
      queues: {} as never, history: {} as never, catalog: {} as never, assets: {} as never,
      exports: {} as never, workRounds: {} as never, assetNames: new AssetNamesService({ db, files }), archives: {} as never,
      importAssets: {} as never, gateway: {} as never, mediaJobs: {} as never,
    });
    const reload = async () => (await createPgConversationStores(db).forOwner(a).chats.read(chatId))!.chat as unknown as SuperAgentChat;
    function replica() {
      const turns = createLocalAgentTurns(db, store, config);
      const auth = { config, store, isPilotTurnActive: turns.isActive };
      const app = new Hono<AuthEnv>();
      app.onError((err, c) => {
        if (err instanceof CloudError) return c.json({ code: err.code }, err.status as 400);
        throw err;
      });
      mountLocalAgentTurns(app, createAuthMiddleware(auth), turns);
      app.route('/', createMcpHttpRoutes({
        auth, config, dispatcher: new McpToolDispatcher(config, ports), sessionStore: new InMemoryMcpSessionStore(),
      }));
      return { app, turns };
    }
    const first = replica();
    const second = replica();
    const post = async (server: ReturnType<typeof replica>, session: { token: string }, path: string, body: unknown,
      expected = 200, overrides: Record<string, string> = {}) => {
      const res = await server.app.request(config.APP_PUBLIC_ORIGIN + base + path, {
        method: 'POST', body: JSON.stringify(body),
        headers: { Origin: config.APP_PUBLIC_ORIGIN, Cookie: 'om_session=' + session.token, 'Content-Type': 'application/json', ...overrides },
      });
      assert.equal(res.status, expected, path || 'start');
      return await res.json() as { context?: { project?: { id: string } }; historyCursor: number; turnId: string; ackSeq: number; mcp?: { token: string }; status: string };
    };
    const list = (token: string) => rpc(second.app, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Authorization: 'Bearer ' + token });
    try {
      for (const { userId } of [a, b]) {
        await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [userId, userId]);
      }
      for (const workspace of [workspaceId, otherWorkspace]) {
        await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [workspace, workspace, a.userId]);
        for (const actor of [a, b]) {
          await pool.query('INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,$3)', [workspace, actor.userId, 'editor']);
          await createPgConversationStores(db).forOwner({ ...actor, workspaceId: workspace }).chats.save({
            id: chatId, title: 'Test', messages: [], state: 'idle', approvals: [], artifacts: [],
          }, { version: null });
        }
      }
      const alice = await createBrowserSession(store, a);
      const otherDevice = await createBrowserSession(store, a);
      const bob = await createBrowserSession(store, b);
      await post(first, alice, '', pending, 403, { Origin: 'https://untrusted.example' });
      await post(first, alice, '', { ...pending, engine: 'claude' }, 400);
      const turn = await post(first, alice, '', pending);
      const path = '/' + turn.turnId;
      assert.equal((await post(second, alice, '', pending)).turnId, turn.turnId);
      await post(second, alice, '', { ...pending, requestId: randomUUID() }, 409);
      assert.equal(await createPgPilotTurnStores(db, config).forOwner(a).hold(chatId, 'gateway'), false);
      const renewed = await post(second, alice, path + '/renew', {});
      const claims = verifyPilotTurnToken(renewed.mcp!.token, config.SESSION_SECRET!);
      assert.deepEqual(claims, { ...a, chatId, turnId: turn.turnId });
      assert.equal(await second.turns.isActive({ ...claims!, ...b }), false);
      assert.equal(await second.turns.isActive({ ...claims!, workspaceId: otherWorkspace }), false);
      assert.equal(await second.turns.isActive({ ...claims!, chatId: randomUUID() }), false);
      const manifest = await list(turn.mcp!.token);
      assert.equal(manifest.status, 200);
      const names = ((await manifest.json()) as {result:{tools:{name:string}[]}}).result.tools.map(tool => tool.name);
      assert.ok(names.includes('opendesign_file_write') && names.includes('openmotion_assets_use'));
      assert.ok(!names.includes('opendesign_publish'));
      const foreign = await post(second, bob, '', pending);
      assert.notEqual(foreign.turnId, turn.turnId);
      const batch = { events: [{ turnId: turn.turnId, seq: 1, event: { type: 'message.delta', delta: 'saved' } }] };
      for (const session of [bob, otherDevice]) {
        await post(second, session, path + '/events', batch, 404);
        await post(second, session, path + '/renew', {}, 404);
        await post(second, session, path + '/finish', { status: 'stopped' }, 404);
      }
      await post(first, alice, '/' + foreign.turnId + '/finish', { status: 'stopped' }, 404);
      await post(first, alice, path + '/renew', {}, 401, { Authorization: 'Bearer ' + foreign.mcp!.token });
      await post(second, alice, path + '/events', batch, 404, { 'X-OpenMotion-Workspace-Id': otherWorkspace });
      await post(first, alice, path + '/events', { events: [{ ...batch.events[0], seq: 2 }] }, 409);
      await post(first, alice, path + '/events', { events: [{ ...batch.events[0], turnId: foreign.turnId }] }, 409);
      for (const server of [second, first]) {
        assert.equal((await post(server, alice, path + '/events', batch)).ackSeq, 1);
      }
      const saved = (await createPgConversationStores(db).forOwner(a).chats.read(chatId))!.chat;
      assert.deepEqual(saved.messages.map(message => message.text), [pending.prompt, 'saved']);
      assert.ok(!JSON.stringify(saved).includes(alice.sessionId));
      assert.ok(!JSON.stringify(saved).includes(turn.mcp!.token));
      await post(second, alice, path + '/finish', { status: 'stopped' });
      await post(first, alice, path + '/finish', { status: 'stopped' });
      assert.equal((await post(first, alice, '', pending)).mcp, undefined);
      assert.equal((await list(renewed.mcp!.token)).status, 401);
      assert.equal((await list(foreign.mcp!.token)).status, 200);
      await post(first, alice, path + '/events', batch, 409);
      await pool.query("UPDATE agent_turns SET heartbeat_at = now() - interval '1 minute' WHERE user_id=$1", [b.userId]);
      assert.equal((await list(foreign.mcp!.token)).status, 403);
      await post(first, bob, '/' + foreign.turnId + '/renew', {}, 409);
      const next = await post(first, bob, '', { ...pending, requestId: randomUUID() });
      assert.equal((await list(foreign.mcp!.token)).status, 403);
      assert.equal((await list(next.mcp!.token)).status, 200);
      await store.updateSessionWorkspace(bob.sessionId, otherWorkspace);
      assert.equal((await list(next.mcp!.token)).status, 403);
      // Desktop reservations survive a lost response but cannot be claimed by a new attempt.
      const device = await createBrowserSession(store, { ...a, workspaceId: otherWorkspace });
      const attemptId = randomUUID();
      const desktop = { ...pending, requestId: randomUUID(), attemptId, deviceId: randomUUID(), deviceName: 'OpenDesign ABC123' };
      const grant = await post(first, device, '', desktop);
      const endpoint = '/' + grant.turnId;
      assert.ok(Number.isInteger(grant.historyCursor));
      assert.equal((await post(second, device, '', desktop)).turnId, grant.turnId);
      await post(second, device, '', { ...desktop, attemptId: randomUUID() }, 409);
      await post(first, device, '', { ...desktop, model: 'another' }, 409);
      await post(second, device, endpoint + '/renew', {}, 409);
      await post(second, device, endpoint + '/renew', { attemptId });
      const events = [{ turnId: grant.turnId, seq: 1, event: { type: 'message.complete', text: 'done' } }];
      await post(first, device, endpoint + '/events', { attemptId: randomUUID(), events }, 409);
      assert.equal((await post(second, device, endpoint + '/events', { attemptId, events })).ackSeq, 1);
      const finish = { attemptId, status: 'completed', localFilesChanged: false };
      await post(first, device, endpoint + '/finish', { ...finish, attemptId: randomUUID() }, 409);
      const finished = await post(second, device, endpoint + '/finish', finish);
      assert.ok(finished.historyCursor > grant.historyCursor);
      assert.equal((await post(first, device, endpoint + '/finish', finish)).historyCursor, finished.historyCursor);
      const delayed = [{ turnId: grant.turnId, seq: 2, event: { type: 'turn.completed' } }];
      await post(first, device, endpoint + '/events', { attemptId: randomUUID(), events: delayed }, 409);
      await post(first, device, endpoint + '/events', { attemptId, events: [{ ...delayed[0], turnId: foreign.turnId }] }, 409);
      const followUp = { ...desktop, requestId: randomUUID(), attemptId: randomUUID() };
      await post(second, device, '', { ...followUp, deviceId: randomUUID() }, 409);
      const continued = await post(first, device, '', followUp);
      assert.equal(continued.historyCursor, finished.historyCursor);
      await post(first, device, '/' + continued.turnId + '/finish', { ...finish, attemptId: followUp.attemptId });

      await t.test('Motion creation and follow-up writes select the project and lock it across replicas', async () => {
        const start = () => post(first, alice, '', { ...pending, requestId: randomUUID() });
        const created = await start();
        const token = created.mcp!.token;
        const tools = (await (await list(token)).json() as { result: { tools: {
          name: string; description: string; inputSchema: { properties: { studio?: { enum: string[] } } };
        }[] } }).result.tools;
        for (const tool of tools.filter(tool => /^opendesign_(project|file)_/.test(tool.name))) {
          assert.deepEqual(tool.inputSchema.properties.studio?.enum, ['motion']);
          assert.doesNotMatch(tool.description, /Game|Design|TV/);
        }
        assert.match(tools.find(tool => tool.name === 'openmotion_assets_use')!.description, /signed in/);
        const rejected = await callTool(second.app, token, 'opendesign_project_write', { studio: 'game', action: 'create' });
        assert.equal(rejected.result.isError, true);
        await post(first, alice, '/' + created.turnId + '/events', { events: [{
          turnId: created.turnId, seq: 1, event: { type: 'artifact.upsert', artifact: { projectId: randomUUID() } },
        }] });
        assert.equal((await reload()).artifacts.length, 0);
        const create = await callTool(second.app, token, 'opendesign_project_write', {
          studio: 'motion', action: 'create', requestId: randomUUID(), requirements: 'A sunrise', title: 'Sunrise',
        });
        assert.ok(!create.result.isError, create.result.structuredContent.error?.message);
        const { projectId, revision, version } = create.result.structuredContent;
        assert.equal(typeof projectId, 'string');
        const lock = () => findActiveMotionAgentTurn(db, workspaceId, projectId as string);
        assert.deepEqual(await lock(), { chatId, state: 'running' });
        await post(first, alice, '/' + created.turnId + '/finish', { status: 'completed' });
        assert.equal(await lock(), null);
        const chat = await reload();
        await assert.rejects(ports.localMotion!.bind({ ...a, chatId, turnId: created.turnId }, projectId as string),
          (error: unknown) => error instanceof CloudError && error.status === 404);
        assert.equal(chat.artifacts.length, 1);
        assert.equal(chat.artifacts[0].projectId, projectId);
        assert.equal(chat.artifacts[0].title, 'Sunrise');
        assert.equal(chat.activeArtifactId, chat.artifacts[0].id);
        assert.equal(chat.localTurn?.motionProjectId, projectId);
        assert.equal((await createPgConversationStores(db).forOwner(b).chats.read(chatId))!.chat.activeArtifactId, undefined);
        const edit = await start();
        assert.equal(edit.context?.project?.id, projectId);
        const inventory = await callTool(second.app, edit.mcp!.token, 'opendesign_file_read', {});
        assert.ok(!inventory.result.isError, inventory.result.structuredContent.error?.message);
        const write = await callTool(second.app, edit.mcp!.token, 'opendesign_file_write', {
          action: 'write', expectedRevision: revision, expectedVersionId: (version as { versionId: string }).versionId,
          files: [{ path: 'index.html', content: '<html><body>Sunrise</body></html>' }],
        });
        assert.ok(!write.result.isError, write.result.structuredContent.error?.message);
        assert.equal(write.result.structuredContent.projectId, projectId);
        assert.notEqual(write.result.structuredContent.revision, revision);
        assert.deepEqual(await lock(), { chatId, state: 'running' });
        const updated = await reload();
        assert.equal(updated.artifacts.length, 1);
        assert.equal(updated.artifacts[0].revision, write.result.structuredContent.revision);
        assert.equal(updated.localTurn?.motionProjectId, projectId);
        await post(second, alice, '/' + edit.turnId + '/finish', { status: 'completed' });
      });

      for (const late of [false, true]) {
        await t.test('completed answer survives reload when final message arrives ' + (late ? 'after' : 'before') + ' finish', async () => {
          const { turnId } = await post(first, alice, '', { ...pending, requestId: randomUUID() });
          const url = '/' + turnId;
          const send = (seq: number, event: object) => ({ events: [{ turnId, seq, event }] });
          await post(first, alice, url + '/events', send(1, { type: 'message.delta', delta: 'I changed' }));
          const final = send(2, { type: 'message.complete', text: 'I changed the sky.' });
          const complete = () => post(second, alice, url + '/finish', { status: 'completed' });
          if (late) {
            await complete();
            await post(second, otherDevice, url + '/events', final, 404);
            await post(second, bob, url + '/events', final, 404);
            await post(second, alice, url + '/events', send(3, final.events[0].event), 409);
            await post(second, alice, url + '/events', send(2, { type: 'approval.requested', approvalId: 'x', kind: 'file', summary: 'x' }), 409);
          }
          const delivered = await post(first, alice, url + '/events', final);
          assert.equal(delivered.status, late ? 'completed' : 'running');
          assert.equal((await complete()).ackSeq, 2);
          const retry = await post(second, alice, url + '/events', final);
          assert.equal(retry.ackSeq, 2);
          assert.equal(retry.status, 'completed');
          assert.equal(retry.mcp, undefined);
          const chat = await reload();
          assert.equal(chat.messages.at(-1)?.text, 'I changed the sky.');
          assert.equal(chat.messages.at(-1)?.status, 'completed');
          assert.equal(chat.state, 'idle');
          assert.equal(chat.localTurn?.status, 'completed');
          assert.equal(chat.turnActivity, undefined);
          await post(second, alice, url + '/renew', {}, 404);
          await post(second, alice, path + '/events', batch, 404);
        });
      }

      const logout = await post(second, alice, '', { ...pending, requestId: randomUUID() });
      await store.revokeSessionById(alice.sessionId);
      assert.equal((await list(logout.mcp!.token)).status, 403);
    } finally {
      await pool.query('DELETE FROM workspaces WHERE id IN ($1, $2)', [workspaceId, otherWorkspace]);
      await pool.query('DELETE FROM users WHERE id IN ($1, $2)', [a.userId, b.userId]);
      await close();
    }
  });
