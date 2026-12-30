import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../../src/db/client.ts';
import { createPgHtmlCommunityStore } from '../../src/services/html-community/pg-store.ts';

test('duplicate profile handles recover inside a savepoint', async () => {
  const taken = new Set<string>();
  const transaction = () => {
    let aborted = false;
    return {
      execute: async () => {},
      transaction: async <T>(run: (tx: unknown) => Promise<T>) => run(transaction()),
      insert: () => ({
        values: ({ handle }: { handle: string }) => ({
          onConflictDoUpdate: async () => {
            assert.equal(aborted, false, 'profile writes need an active transaction');
            if (taken.has(handle)) {
              aborted = true;
              throw Object.assign(new Error('Handle taken'), { code: '23505' });
            }
            taken.add(handle);
          },
        }),
      }),
    };
  };
  const store = createPgHtmlCommunityStore(transaction() as unknown as Database);
  const save = (viewerId: string) => store.withUserLock(viewerId, scoped => scoped.saveProfile({
    viewerId, handle: 'orbit', displayName: 'Orbit', bio: '', engagements: [], updatedAt: Date.now(),
    follows: { categories: [], topics: [], authors: [] },
    likedIds: [], bookmarkedIds: [], notInterestedIds: [], reactions: {},
  }));
  assert.equal((await save('first')).handle, 'orbit');
  assert.equal((await save('other')).handle, 'orbit-other');
});
