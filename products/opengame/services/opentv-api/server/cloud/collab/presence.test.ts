import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpenTvPresenceStore } from './presence.ts';

test('OpenTV presence store tracks multiple viewers per project and clears on private switch', async () => {
  const store = createOpenTvPresenceStore();
  try {
    const ref = { workspaceId: 'ws-team-tv', projectId: 'proj-tv-1' };
    const otherRef = { workspaceId: 'ws-team-tv', projectId: 'proj-tv-2' };

    const first = await store.touch(ref, {
      userId: 'mem-1',
      displayName: 'Elian Yang',
      avatarUrl: 'https://cdn.example.com/elian.png',
      role: 'owner',
    });
    assert.equal(first.length, 1);
    assert.equal(first[0]?.displayName, 'Elian Yang');

    const second = await store.touch(ref, {
      userId: 'mem-2',
      displayName: 'Yaxin Qi',
      role: 'admin',
    });
    assert.equal(second.length, 2);
    assert.deepEqual(
      second.map((v) => v.userId),
      ['mem-1', 'mem-2'],
    );

    // Other projects stay isolated
    const other = await store.touch(otherRef, {
      userId: 'mem-3',
      displayName: 'Yuanxi Han',
      role: 'editor',
    });
    assert.equal(other.length, 1);

    // Clearing project 1 removes all viewers from project 1 only
    await store.clear(ref);
    const afterClear = await store.touch(ref, {
      userId: 'mem-1',
      displayName: 'Elian Yang',
      role: 'owner',
    });
    assert.equal(afterClear.length, 1);
    assert.equal(afterClear[0]?.userId, 'mem-1');
  } finally {
    store.close();
  }
});

test('OpenTV presence store strips opaque UUID or self-id display names', async () => {
  const store = createOpenTvPresenceStore();
  try {
    const viewers = await store.touch(
      { workspaceId: 'ws-team-tv', projectId: 'proj-tv-3' },
      {
        userId: 'mem-uuid',
        displayName: '550e8400-e29b-41d4-a716-446655440000',
        role: 'member',
      },
    );
    assert.equal(viewers.length, 1);
    assert.equal(viewers[0]?.displayName, '');
  } finally {
    store.close();
  }
});
