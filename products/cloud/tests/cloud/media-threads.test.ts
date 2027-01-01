import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { apiUrl, CLOUD_API_PREFIX } from '../../shared/api-paths.ts';
import { appendMediaTurn, type MediaThreadRecord } from '../../shared/media-threads.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createDbHandle, createDbPool } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import {
  createMediaThreadRoutes,
  createPgMediaThreadStore,
  mountMediaThreadRoutes,
  type MediaThreadStore,
} from '../../src/routes/media-threads.ts';

const ONLINE_DB_URL = runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL || runtimeEnv.source.TEST_DATABASE_URL;
const mediaThreadsApi = (suffix = '') => apiUrl(`media-threads${suffix}`);
const cloudMediaThreadsApi = (suffix = '') => `${CLOUD_API_PREFIX}/media-threads${suffix}`;

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    type: 'session',
    userId: overrides.userId ?? randomUUID(),
    workspaceId: overrides.workspaceId ?? randomUUID(),
    role: overrides.role ?? 'editor',
    scopes: overrides.scopes ?? ['assets:read', 'assets:write'],
    effectiveWriteAccess: overrides.effectiveWriteAccess ?? 'writable',
    ...overrides,
  } as AuthContext;
}

function makeStubStore(): MediaThreadStore {
  return {
    async list() {
      return [];
    },
    async get() {
      return null;
    },
    async append(_owner, input) {
      return {
        created: !input.id,
        thread: {
          id: input.id ?? input.turn.ids[0]!,
          turns: [input.turn],
          updatedAt: input.updatedAt ?? Date.now(),
        },
      };
    },
    async importLegacy(_owner, threads) {
      return { imported: threads.length };
    },
    async update(_owner, threadId, changes) {
      return {
        id: threadId,
        turns: [{ kind: 'image', scene: 'text-to-image', ids: [threadId] }],
        ...(changes.title ? { title: changes.title } : {}),
        ...(changes.pinned ? { pinned: true } : {}),
        updatedAt: Date.now(),
      };
    },
    async remove() {
      return true;
    },
  };
}

it('extends an interrupted image turn once without replacing later messages', () => {
  const first = { kind: 'image' as const, scene: 'text-to-image', ids: ['one'] };
  const followUp = { ...first, ids: ['other'] };
  const finished = { ...first, ids: ['one', 'two', 'three', 'four'] };
  const turns = appendMediaTurn([first, followUp], finished);
  assert.deepEqual(turns, [finished, followUp]);
  assert.deepEqual(appendMediaTurn(turns, first), turns);
  assert.deepEqual(appendMediaTurn(turns, finished), turns);
});

describe('media-threads routes: auth, RBAC, and validation', () => {
  it('returns 401 when auth context is missing', async () => {
    const app = createMediaThreadRoutes({ store: makeStubStore(), getAuth: () => undefined });
    const res = await app.request('/');
    assert.equal(res.status, 401);
  });

  it('enforces viewer role, missing scopes, and readonly workspace on writes', async () => {
    const viewerApp = createMediaThreadRoutes({
      store: makeStubStore(),
      getAuth: () => makeAuth({ role: 'viewer' }),
    });
    const viewerRead = await viewerApp.request('/');
    assert.equal(viewerRead.status, 200);
    const viewerPost = await viewerApp.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turn: { kind: 'image', scene: 'text-to-image', ids: ['job-1'] } }),
    });
    assert.equal(viewerPost.status, 403);

    const readonlyApp = createMediaThreadRoutes({
      store: makeStubStore(),
      getAuth: () => makeAuth({ effectiveWriteAccess: 'read_only' }),
    });
    const readonlyPatch = await readonlyApp.request('/job-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Blocked' }),
    });
    assert.equal(readonlyPatch.status, 403);

    const readOnlyScopeApp = createMediaThreadRoutes({
      store: makeStubStore(),
      getAuth: () => makeAuth({ scopes: ['assets:read'] }),
    });
    const scopeDelete = await readOnlyScopeApp.request('/job-1', { method: 'DELETE' });
    assert.equal(scopeDelete.status, 403);
  });

  it('rejects malformed payloads and empty titles with 400', async () => {
    const app = createMediaThreadRoutes({
      store: makeStubStore(),
      getAuth: () => makeAuth(),
    });
    const badPost = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turn: { kind: 'image', scene: 'text-to-image', ids: [] } }),
    });
    assert.equal(badPost.status, 400);

    const emptyPatch = await app.request('/job-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(emptyPatch.status, 400);
  });
});

describe('media-threads PostgreSQL E2E', () => {
  it(
    'persists create, append, rename, pin ordering, delete tombstoning, legacy import, and tenant isolation across /motion-api and /cloud-api',
    { skip: !ONLINE_DB_URL },
    async () => {
      const baseUrl = ONLINE_DB_URL!;
      const adminPool = createDbPool({ connectionString: baseUrl, max: 2, allowExitOnIdle: true });
      const tempDbName = `opengame_mt_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      let targetUrl = baseUrl;
      let createdTempDb = false;

      try {
        try {
          await adminPool.query(`CREATE DATABASE "${tempDbName}"`);
          const parsed = new URL(baseUrl);
          parsed.pathname = `/${tempDbName}`;
          targetUrl = parsed.toString();
          createdTempDb = true;
        } catch {
          targetUrl = baseUrl;
        }

        await runMigrations({ connectionString: targetUrl });
        const handle = createDbHandle({ connectionString: targetUrl });
        const wsA = randomUUID();
        const wsB = randomUUID();
        const userA = randomUUID();
        const userB = randomUUID();

        try {
          for (const userId of [userA, userB]) {
            await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [userId, userId]);
          }
          await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [wsA, wsA, userA]);
          await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [wsB, wsB, userA]);

          let activeAuth = makeAuth({ workspaceId: wsA, userId: userA });
          const app = new Hono<AuthEnv>();
          mountMediaThreadRoutes(app, {
            db: handle.db,
            auth: async (c, next) => {
              c.set('auth', activeAuth);
              await next();
            },
          });

          // 1. Create thread via /motion-api/media-threads
          const createRes = await app.request(mediaThreadsApi(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              turn: { kind: 'image', scene: 'text-to-image', ids: ['job-img-1', 'job-img-2'] },
              updatedAt: 1700000001000,
            }),
          });
          assert.equal(createRes.status, 201);
          const created = (await createRes.json()) as { thread: MediaThreadRecord };
          assert.equal(created.thread.id, 'job-img-1');
          assert.equal(created.thread.turns.length, 1);

          // 2. Append follow-up turn via /cloud-api/media-threads alias + verify idempotent duplicate
          const appendBody = JSON.stringify({
            id: 'job-img-1',
            turn: { kind: 'video', scene: 'image-to-video', ids: ['job-vid-1'] },
            updatedAt: 1700000002000,
          });
          const appendRes = await app.request(cloudMediaThreadsApi(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: appendBody,
          });
          assert.equal(appendRes.status, 200);
          const appended = (await appendRes.json()) as { thread: MediaThreadRecord };
          assert.equal(appended.thread.turns.length, 2);

          const dupRes = await app.request(mediaThreadsApi(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: appendBody,
          });
          assert.equal(dupRes.status, 200);
          const dup = (await dupRes.json()) as { thread: MediaThreadRecord };
          assert.equal(dup.thread.turns.length, 2, 'duplicate last turn must be idempotent');

          // 3. Create newer second thread, then pin the older first thread and rename it
          const createSecond = await app.request(mediaThreadsApi(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              turn: { kind: 'music', scene: 'music', sound: 'speech', ids: ['job-audio-1'] },
              updatedAt: 1700000009000,
            }),
          });
          assert.equal(createSecond.status, 201);

          const patchRes = await app.request(mediaThreadsApi('/job-img-1'), {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: '  Hero Cut  ', pinned: true }),
          });
          assert.equal(patchRes.status, 200);
          const patched = (await patchRes.json()) as { thread: MediaThreadRecord };
          assert.equal(patched.thread.title, 'Hero Cut');
          assert.equal(patched.thread.pinned, true);

          // 4. List order: pinned thread comes first despite older updatedAt
          const listRes = await app.request(mediaThreadsApi());
          assert.equal(listRes.status, 200);
          const listed = (await listRes.json()) as { threads: MediaThreadRecord[] };
          assert.deepEqual(
            listed.threads.map((item) => item.id),
            ['job-img-1', 'job-audio-1'],
          );

          // 5. Deep link lookup by threadId
          const getRes = await app.request(mediaThreadsApi('/job-img-1'));
          assert.equal(getRes.status, 200);
          const got = (await getRes.json()) as { thread: MediaThreadRecord };
          assert.equal(got.thread.title, 'Hero Cut');
          assert.equal(got.thread.turns.length, 2);

          // 6. Legacy one-time import is idempotent and does not overwrite existing cloud threads
          const importPayload = {
            threads: [
              {
                id: 'job-img-1',
                title: 'Stale Local Title',
                turns: [{ kind: 'image', scene: 'text-to-image', ids: ['job-img-1'] }],
                updatedAt: 1700000000000,
              },
              {
                id: 'job-legacy-1',
                title: 'Imported Legacy',
                turns: [{ kind: 'image', scene: 'relight', ids: ['job-legacy-1'] }],
                updatedAt: 1700000005000,
              },
            ],
          };
          const importFirst = await app.request(mediaThreadsApi('/import'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(importPayload),
          });
          assert.equal(importFirst.status, 200);
          assert.deepEqual(await importFirst.json(), { imported: 1 });

          const importSecond = await app.request(mediaThreadsApi('/import'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(importPayload),
          });
          assert.equal(importSecond.status, 200);
          assert.deepEqual(await importSecond.json(), { imported: 0 });

          const afterImport = (await (await app.request(mediaThreadsApi('/job-img-1'))).json()) as {
            thread: MediaThreadRecord;
          };
          assert.equal(afterImport.thread.title, 'Hero Cut', 'existing cloud thread must not be overwritten by import');

          // 7. Tenant isolation: another user in same workspace and same user in another workspace cannot read/modify
          for (const foreignAuth of [
            makeAuth({ workspaceId: wsA, userId: userB }),
            makeAuth({ workspaceId: wsB, userId: userA }),
          ]) {
            activeAuth = foreignAuth;
            const foreignList = (await (await app.request(mediaThreadsApi())).json()) as {
              threads: MediaThreadRecord[];
            };
            assert.deepEqual(foreignList.threads, []);
            assert.equal((await app.request(mediaThreadsApi('/job-img-1'))).status, 404);
            assert.equal(
              (
                await app.request(mediaThreadsApi('/job-img-1'), {
                  method: 'PATCH',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ title: 'Hijack' }),
                })
              ).status,
              404,
            );
            assert.equal(
              (
                await app.request(mediaThreadsApi(), {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    id: 'job-img-1',
                    turn: { kind: 'image', scene: 'text-to-image', ids: ['job-hijack'] },
                  }),
                })
              ).status,
              404,
            );
            const foreignDelete = await app.request(mediaThreadsApi('/job-img-1'), { method: 'DELETE' });
            assert.deepEqual(await foreignDelete.json(), { ok: true, deleted: false });
          }

          // 8. Owner delete removes thread and late follow-up append returns 404 without reviving it
          activeAuth = makeAuth({ workspaceId: wsA, userId: userA });
          const delRes = await app.request(mediaThreadsApi('/job-img-1'), { method: 'DELETE' });
          assert.equal(delRes.status, 200);
          assert.deepEqual(await delRes.json(), { ok: true, deleted: true });

          const lateAppend = await app.request(mediaThreadsApi(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: 'job-img-1',
              turn: { kind: 'image', scene: 'text-to-image', ids: ['job-late-1'] },
            }),
          });
          assert.equal(lateAppend.status, 404);
          assert.equal((await app.request(mediaThreadsApi('/job-img-1'))).status, 404);

          // 9. Second independent replica store reads the same persisted state
          const replicaStore = createPgMediaThreadStore(handle.db);
          const replicaList = await replicaStore.list({ workspaceId: wsA, userId: userA });
          assert.deepEqual(
            replicaList.map((item) => item.id),
            ['job-audio-1', 'job-legacy-1'],
          );
        } finally {
          await handle.pool.query('DELETE FROM workspaces WHERE id = ANY($1)', [[wsA, wsB]]);
          await handle.pool.query('DELETE FROM users WHERE id = ANY($1)', [[userA, userB]]);
          await handle.close();
        }
      } finally {
        if (createdTempDb) {
          // fail-open: best-effort cleanup of ephemeral test database after assertions complete
          await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => {});
        }
        await adminPool.end();
      }
    },
  );
});
