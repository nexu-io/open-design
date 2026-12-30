import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { gameWebPublications, users } from '../../src/db/schema/index.ts';
import { createPgHtmlCommunityStore } from '../../src/services/html-community/pg-store.ts';
import { createHarness } from './html-community.fixture.ts';
import { publicationOwners } from './html-community-test-store.ts';
import { bundle, pgOnly } from './html-review.fixture.ts';

const alice = { userId: 'user-free-1', signedIn: true, plan: 'free', displayName: 'Alice', handle: 'alice' };
const bob = 'user-plus-1';

test('only the publisher of a link can submit it to Explore', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const submit = async (userId: string, body: object) => {
    const response = await h.app.request(apiUrl('html-community/submissions'), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': userId },
      body: JSON.stringify({ title: 'Orbit', ...body }),
    });
    return [response.status, (await response.json()).error?.code];
  };
  const { submission } = await h.service.uploadAndDeploy(alice, { ...bundle, visibility: 'unlisted' });
  const design = randomUUID();
  publicationOwners.set(design, alice.userId);
  t.after(() => publicationOwners.delete(design));
  const designUrl = `${h.shareOrigin}/share/design/${design}/index.html`;

  const refused = [403, 'LINK_NOT_OWNED'];
  for (const shareUrl of [submission.shareUrl, designUrl]) {
    assert.deepEqual(await submit(bob, { shareUrl }), refused);
    assert.deepEqual(await submit(alice.userId, { shareUrl }), [201, undefined]);
  }
  for (const path of ['html/unknown/', `game/${randomUUID()}/index.html`, 'motion/', `html/${submission.slug}%2F..%2Fother/`]) {
    assert.deepEqual(await submit(alice.userId, { shareUrl: `${h.shareOrigin}/share/${path}` }), refused, path);
  }
  // Neither URL may point at somebody else's work.
  const other = (await h.service.uploadAndDeploy({ ...alice, userId: bob }, {
    ...bundle, title: 'Bob', htmlContent: '<!doctype html><title>Bob</title><main>Bob</main>', visibility: 'unlisted',
  })).submission;
  assert.deepEqual(await submit(bob, { shareUrl: other.shareUrl, previewUrl: designUrl }), refused);
  assert.equal((await h.store.listAuthorSubmissions(bob)).length, 1);
});

test('PostgreSQL resolves the account that currently publishes a link', pgOnly, async t => {
  const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
  await runMigrations({ connectionString });
  const { db, close } = createDbHandle({ connectionString, max: 1 });
  t.after(close);
  const store = createPgHtmlCommunityStore(db);
  const publish = async (appUserId: string | null, status: 'published' | 'stopped') => {
    const [user] = await db.insert(users).values({ oidcSub: randomUUID(), appUserId, displayName: 'Creator' }).returning();
    const slug = randomUUID();
    await db.insert(gameWebPublications).values({
      gameId: randomUUID(), workspaceId: randomUUID(), ownerId: user!.id, targetKind: 'design', slug,
      frozenRevision: 'r1', title: 'Orbit', status, fileCount: 1, totalBytes: 1,
    });
    return { slug, userId: user!.id };
  };
  const account = randomUUID();
  assert.equal(await store.findPublicationOwner((await publish(account, 'published')).slug), account);
  const local = await publish(null, 'published');
  assert.equal(await store.findPublicationOwner(local.slug), local.userId);
  assert.equal(await store.findPublicationOwner((await publish(randomUUID(), 'stopped')).slug), null);
  assert.equal(await store.findPublicationOwner(randomUUID()), null);
  assert.equal(await store.findPublicationOwner('not-a-slug'), null);
});
