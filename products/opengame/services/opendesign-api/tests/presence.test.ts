import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Redis } from 'ioredis';
import { createPresenceStore } from '../src/collab/presence.js';
import { moveProject } from '../src/collab/move.js';
import { createProjectFromTemplate, updateProjectVisibility } from '../src/collab/projects.js';
import { changeProjectTrash } from '../src/collab/trash.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { getProjectPollingState } from '../src/write/index.js';
import { handleWriteRequest } from '../src/write/http.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const actor: DesignAuthContext = {
  workspaceId: 'team', workspaceType: 'team', workspaceMemberId: 'z', appUserId: 'u',
  displayName: 'Zoë', role: 'owner', effectiveWriteAccess: 'writable', membershipVersion: null,
};
const peer = { ...actor, workspaceMemberId: 'a', appUserId: 'other', displayName: 'Ada' };
const home = { ...actor, workspaceId: 'home', workspaceType: 'personal' as const };

for (const redis of [false, true]) {
  const url = process.env.PRESENCE_TEST_REDIS_URL;
  test(`authorized polling, deduplication, expiry and revocation (${redis ? 'Redis' : 'memory'})`,
    { skip: redis && !url }, async t => {
      const presence = createPresenceStore(redis ? { REDIS_URL: url! } : {});
      t.after(() => presence.close());
      const deps = { db: createSqlitePgDb(t), shelf: createMemoryShelf(), presence,
        authorizeDesign: createMockAuthorizeDesign([actor, home]) };
      const { projectId, workspaceId } = await createProjectFromTemplate(deps, {
        workspaceId: 'team', templateId: 'blank', requestId: 'init',
      });
      const ref = { projectId, workspaceId };
      const poll = async (who = actor, filePath = 'index.html') => {
        const res = await handleWriteRequest({ ...deps, authorize: createMockAuthorizeDesign(who) },
          new Request(`http://local/api/design/projects/${projectId}/state?workspaceId=team&filePath=${encodeURIComponent(filePath)}`));
        assert.equal(res.status, 200);
        return (await res.json()).activeViewers;
      };
      if (!redis) t.mock.timers.enable({ apis: ['setTimeout'] });
      const first = await poll();
      assert.deepEqual(first, [{ memberId: 'z', displayName: 'Zoë', role: 'owner', filePath: 'index.html' }]);
      assert.deepEqual(await poll(), first);
      await poll(peer);
      const both = await poll(peer, '目录/a b.html');
      assert.deepEqual(both.map((v: { memberId: string }) => v.memberId), ['a', 'z']);
      assert.equal(both[0].filePath, '目录/a b.html');
      for (const path of ['/root', '../hidden', 'x\\y', 'x\n', 'x'.repeat(513)]) {
        assert.equal((await poll(peer, path))[0].filePath, undefined);
      }
      assert.equal((await poll({ ...peer, displayName: 'a' }))[0].displayName, '');
      if (redis) {
        const client = new Redis(url!);
        t.after(() => client.disconnect());
        const key = `od:presence:v1:team:${projectId}`;
        assert.ok(await client.ttl(key) <= 20 && await client.ttl(key) >= 15);
        await client.hset(key, 'a', '0:{}');
        assert.deepEqual(await poll(), first);
        assert.equal(await client.hlen(key), 1);
      } else {
        t.mock.timers.tick(20_001);
        assert.deepEqual(await poll(), first);
      }
      const touch = t.mock.method(presence, 'touch');
      await assert.rejects(getProjectPollingState({ ...deps, authorize: createMockAuthorizeDesign([]) }, ref), { status: 403 });
      const personal = { ...actor, workspaceType: 'personal' as const };
      await getProjectPollingState({ ...deps, authorize: createMockAuthorizeDesign(personal) }, ref);
      assert.equal(touch.mock.callCount(), 0);
      await poll(peer);
      const stale = await getProjectPollingState({ ...deps, authorize: async request => {
        await updateProjectVisibility(deps, { ...ref, visibility: 'private' });
        return deps.authorizeDesign(request);
      } }, ref);
      assert.equal(stale.activeViewers, undefined);
      const count = touch.mock.callCount();
      assert.equal(await poll(), undefined);
      assert.equal(touch.mock.callCount(), count);
      await updateProjectVisibility(deps, { ...ref, visibility: 'team' });
      assert.deepEqual(await poll(), first);
      await poll(peer);
      const removed = await changeProjectTrash(deps, { ...ref, action: 'trash' });
      await changeProjectTrash(deps, { ...removed, action: 'restore' });
      assert.deepEqual(await poll(), first);
      await poll(peer);
      const moved = await moveProject(deps, { ...ref, destinationWorkspaceId: 'home', requestId: 'move' });
      await moveProject(deps, { ...moved, destinationWorkspaceId: 'team', requestId: 'back' });
      await updateProjectVisibility(deps, { ...ref, visibility: 'team' });
      assert.deepEqual(await poll(), first);
    });
}

test('Redis connection failure warns and keeps /state available', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const presence = createPresenceStore({ REDIS_URL: 'redis://127.0.0.1:1', NODE_ENV: 'production' });
  t.after(() => presence.close());
  const deps = { db: createSqlitePgDb(t), shelf: createMemoryShelf(), presence,
    authorizeDesign: createMockAuthorizeDesign(actor) };
  const project = await createProjectFromTemplate(deps, { workspaceId: 'team', templateId: 'blank', requestId: 'init' });
  const state = await getProjectPollingState({ ...deps, authorize: deps.authorizeDesign }, project);
  assert.equal(state.projectId, project.projectId);
  assert.equal(state.activeViewers, undefined);
  await updateProjectVisibility(deps, { ...project, visibility: 'private' });
  assert.ok(warn.mock.callCount() > 0);
});
