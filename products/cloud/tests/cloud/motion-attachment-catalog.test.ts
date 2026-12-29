import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadLibrarySkills } from '../../shared/library-skill-catalog.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { randomUUID } from 'node:crypto';
import {
  findAttachableMotionProject,
  listAttachableMotionProjects,
  motionAttachmentCatalog,
  type MotionAttachmentCatalogSource,
} from '../../src/services/motion-attachment-catalog.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const templates: MotionAttachmentCatalogSource['catalog'] = {
  async getTemplate(id: string) {
    if (id === 'tpl-1') return { title: 'Product launch' } as Awaited<ReturnType<MotionAttachmentCatalogSource['catalog']['getTemplate']>>;
    if (id === 'broken') throw new CloudError('STORAGE_ERROR', 'catalog database down', { status: 500 });
    if (id === 'BAD ID') throw new CloudError('INVALID_ARGUMENT', 'invalid template id', { status: 400 });
    throw new CloudError('NOT_FOUND', `Template '${id}' not found`, { status: 404 });
  },
};

describe('Skill and template lookup for cloud turn attachments (OPEND-6350)', () => {
  const lookup = motionAttachmentCatalog(() => ({ catalog: templates, runtimeRoot: ROOT }));

  it('names a library Skill by its title and a technique card by its technique', async () => {
    const library = (await loadLibrarySkills(ROOT, false))[0];
    assert.deepEqual(await lookup.skill(library.id), { title: library.title });
    const godot = await lookup.skill('godot');
    assert.ok(godot?.technique, 'godot is a Skills page technique card');
    assert.equal(typeof godot.title, 'string');
    assert.equal(await lookup.skill('no-such-skill'), null);
  });

  it('tells a missing template from a catalog failure', async () => {
    assert.deepEqual(await lookup.template('tpl-1'), { title: 'Product launch' });
    assert.equal(await lookup.template('gone'), null);
    assert.equal(await lookup.template('BAD ID'), null);
    await assert.rejects(lookup.template('broken'), /catalog database down/);
  });

  it('is unavailable, not empty, before the api binds its catalog', async () => {
    const unbound = motionAttachmentCatalog(() => undefined);
    for (const call of [unbound.skill('godot'), unbound.template('tpl-1')]) {
      await assert.rejects(call, (error: unknown) => error instanceof CloudError && error.status === 503);
    }
  });

  it('needs the Skills page cards in the runtime root, which the api image ships', async () => {
    const bare = await mkdtemp(path.join(tmpdir(), 'motion-catalog-'));
    try {
      const withoutCards = motionAttachmentCatalog(() => ({ catalog: templates, runtimeRoot: bare }));
      assert.equal(await withoutCards.skill('godot'), null);
    } finally {
      await rm(bare, { recursive: true, force: true });
    }
    const dockerfile = await readFile(path.join(ROOT, 'deploy/Dockerfile.services'), 'utf8');
    const prodBase = dockerfile.slice(dockerfile.indexOf('AS prod-base'));
    assert.match(prodBase, /^COPY studio\/src\/motion\/skillCatalog\.ts \.\/studio\/src\/motion\/skillCatalog\.ts$/m);
    assert.match(prodBase, /^COPY library\/skills\/ \.\/library\/skills\/$/m);
  });
});

describe('Motion project lookup for cloud turn attachments (OPEND-6673, OPEND-6781)', () => {
  const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL;

  it('returns an empty list for a malformed workspace ID without hitting the database', async () => {
    const unusedDb = {} as Parameters<typeof listAttachableMotionProjects>[0];
    assert.deepEqual(await listAttachableMotionProjects(unusedDb, 'not-a-uuid'), []);
    assert.deepEqual(
      await listAttachableMotionProjects(unusedDb, 'not-a-uuid', { restrictToOwnerUserId: randomUUID() }),
      [],
      'a narrowed list still answers a malformed workspace without the database',
    );
  });

  it('finds and lists only projects of the workspace that are not in the trash', { skip: !connectionString }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    await runMigrations({ connectionString });
    const { pool, db, close } = createDbHandle({ connectionString: connectionString! });
    const user = randomUUID(), teammate = randomUUID(), workspace = randomUUID(), other = randomUUID(), session = randomUUID(), otherSession = randomUUID();
    const live = randomUUID(), legacy = randomUUID(), trashed = randomUUID(), theirs = randomUUID(), shared = randomUUID(), sharedTrashed = randomUUID();
    try {
      for (const id of [user, teammate]) await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)', [id, id]);
      for (const [id, sessionId] of [[workspace, session], [other, otherSession]]) {
        await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3)', [id, id, user]);
        await pool.query("INSERT INTO sessions(id,workspace_id,title) VALUES ($1,$2,'test')", [sessionId, id]);
      }
      const insert = (
        id: string,
        workspaceId: string,
        sessionId: string,
        title: string,
        ownerUserId: string | null = null,
        isTrashed = false,
      ) => pool.query(
        'INSERT INTO projects(id,workspace_id,session_id,title,revision,owner_user_id,trashed,trashed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, workspaceId, sessionId, title, '0'.repeat(64), ownerUserId, isTrashed, isTrashed ? new Date() : null],
      );
      await insert(live, workspace, session, 'Promo cut', user);
      await insert(legacy, workspace, session, 'Legacy cut');
      await insert(trashed, workspace, session, 'Old cut', user, true);
      await insert(theirs, other, otherSession, 'Their cut', user);
      // A teammate's own projects of the same workspace, one of them in the trash.
      await insert(shared, workspace, session, 'Team cut', teammate);
      await insert(sharedTrashed, workspace, session, 'Team old cut', teammate, true);

      assert.deepEqual(await findAttachableMotionProject(db, workspace, live), { title: 'Promo cut' });
      const scope = { restrictToOwnerUserId: user };
      assert.deepEqual(await findAttachableMotionProject(db, workspace, live, scope), { title: 'Promo cut' });
      assert.deepEqual(await findAttachableMotionProject(db, workspace, legacy, scope), { title: 'Legacy cut' });
      assert.equal(await findAttachableMotionProject(db, workspace, shared, scope), null);
      assert.equal(await findAttachableMotionProject(db, workspace, trashed), null, 'a project in the trash');
      assert.equal(await findAttachableMotionProject(db, workspace, theirs), null, 'a project of another workspace');
      assert.equal(await findAttachableMotionProject(db, workspace, randomUUID()), null, 'a project that does not exist');
      assert.equal(await findAttachableMotionProject(db, workspace, 'not-a-uuid'), null, 'a malformed ID');

      // Titles rather than order: projects created in the same instant share their ordering key.
      const titles = (rows: Array<{ title: string }>) => rows.map(row => row.title).sort();

      assert.deepEqual(
        titles(await listAttachableMotionProjects(db, workspace)),
        ['Legacy cut', 'Promo cut', 'Team cut'],
        'an unscoped caller lists the non-trashed projects of the requested workspace',
      );
      assert.deepEqual(
        titles(await listAttachableMotionProjects(db, workspace, { restrictToOwnerUserId: user })),
        ['Legacy cut', 'Promo cut'],
        'an OAuth agent lists its own projects and legacy ownerless ones, not a teammate project',
      );
      assert.deepEqual(
        titles(await listAttachableMotionProjects(db, workspace, { restrictToOwnerUserId: teammate })),
        ['Legacy cut', 'Team cut'],
        'and the same for the teammate',
      );
      assert.deepEqual(
        titles(await listAttachableMotionProjects(db, workspace, { restrictToOwnerUserId: 'not-a-uuid' })),
        ['Legacy cut'],
        'a malformed caller ID reaches only the legacy ownerless projects',
      );
    } finally {
      await close();
    }
  });
});
