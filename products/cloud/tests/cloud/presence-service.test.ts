import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPresenceService,
  sanitizePresenceDisplayName,
  sanitizePresenceFilePath,
} from '../../src/services/presence-service.ts';

test('PresenceService tracks multiple viewers in the same project and clears on private switch', async () => {
  const presence = createPresenceService();
  try {
    const ref = { workspaceId: 'ws-team-1', kind: 'design' as const, projectId: 'proj-1' };
    const otherRef = { workspaceId: 'ws-team-1', kind: 'motion' as const, projectId: 'proj-1' };

    const first = await presence.touch(ref, {
      userId: 'user-a',
      displayName: 'Elian Yang',
      avatarUrl: 'https://cdn.example.com/elian.png',
      role: 'owner',
      filePath: 'index.html',
    });
    assert.equal(first.length, 1);
    assert.equal(first[0]?.displayName, 'Elian Yang');
    assert.equal(first[0]?.filePath, 'index.html');

    const second = await presence.touch(ref, {
      userId: 'user-b',
      displayName: 'Yaxin Qi',
      role: 'admin',
    });
    assert.equal(second.length, 2);
    assert.deepEqual(
      second.map((v) => v.userId),
      ['user-a', 'user-b'],
    );

    // Different studio kind with the same projectId stays isolated.
    const motionViewers = await presence.touch(otherRef, {
      userId: 'user-c',
      displayName: 'Yuanxi Han',
      role: 'editor',
    });
    assert.equal(motionViewers.length, 1);
    assert.equal(motionViewers[0]?.userId, 'user-c');

    // Clearing Design project presence leaves Motion untouched.
    await presence.clear(ref);
    const afterClear = await presence.touch(ref, {
      userId: 'user-a',
      displayName: 'Elian Yang',
      role: 'owner',
    });
    assert.equal(afterClear.length, 1);
    assert.equal(afterClear[0]?.userId, 'user-a');
  } finally {
    presence.close();
  }
});

test('Presence sanitizers strip opaque UUID display names and unsafe file paths', () => {
  assert.equal(sanitizePresenceDisplayName('550e8400-e29b-41d4-a716-446655440000', 'u-1'), '');
  assert.equal(sanitizePresenceDisplayName('u-1', 'u-1'), '');
  assert.equal(sanitizePresenceDisplayName('  Elian Yang  ', 'u-1'), 'Elian Yang');

  assert.equal(sanitizePresenceFilePath('index.html'), 'index.html');
  assert.equal(sanitizePresenceFilePath('src/slides/intro.html'), 'src/slides/intro.html');
  assert.equal(sanitizePresenceFilePath('../secret.txt'), undefined);
  assert.equal(sanitizePresenceFilePath('bad:path'), undefined);
});
