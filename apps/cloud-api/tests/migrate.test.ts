import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client, Pool } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { createDbArchiveUploadTokenStore } from '../src/archive/tokens.js';
import { createPgDatabase } from '../src/db/types.js';
import { migrate } from '../src/db/migrate.js';

test('ordered SQL runs once, rolls back the failed version, and resumes on retry', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-migrations-'));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, '0002.sql'), 'second');
  await writeFile(join(dir, '0001.sql'), 'first');
  await writeFile(join(dir, 'README.md'), 'ignore');
  const versions = new Set<string>();
  const events: string[] = [];
  let current: string;
  let fail = true;
  const query = async (sql: string, params: string[]) => {
    if (sql.startsWith('CREATE TABLE')) return;
    if (sql.startsWith('INSERT INTO')) {
      current = params[0]!;
      return { rowCount: versions.has(current) ? 0 : 1 };
    }
    events.push(sql);
    if (sql === 'COMMIT') versions.add(current);
    if (sql === 'second' && fail) throw new Error('invalid SQL');
  };
  const db = { query: query as Client['query'] };
  await assert.rejects(migrate(db, dir), /0002.sql/);
  assert.deepEqual(events, ['BEGIN', 'first', 'COMMIT', 'BEGIN', 'second', 'ROLLBACK']);
  fail = false;
  events.length = 0;
  await migrate(db, dir);
  await migrate(db, dir);
  assert.deepEqual(events.filter((e) => e !== 'BEGIN' && e !== 'COMMIT'), ['second']);
  assert.deepEqual([...versions], ['0001.sql', '0002.sql']);
});

test('archive tickets persist only digests and revoke across PostgreSQL pools',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await migrate(client);
      await migrate(client);
      url.searchParams.set('options', '-c search_path=' + schema);
      const pools = [new Pool({ connectionString: url.href }), new Pool({ connectionString: url.href })] as const;
      try {
        const first = createDbArchiveUploadTokenStore(pools[0]);
        const other = createDbArchiveUploadTokenStore(createPgDatabase(pools[1]));
        const scope = { workspaceId: 'ws', workspaceMemberId: 'member', appUserId: 'user' };
        const token = await first.issueToken(scope);
        const stored = await client.query('SELECT * FROM design_archive_upload_tokens');
        assert.equal(stored.rows[0].token_sha256, createHash('sha256').update(token).digest('hex'));
        assert(!JSON.stringify(stored.rows).includes(token));
        for (const field of Object.keys(scope)) {
          const wrong = { ...scope, [field]: 'different' };
          await assert.rejects(other.verifyToken(token, wrong), { status: 401 });
          await assert.rejects(other.revokeToken(token, wrong), { status: 401 });
        }
        await other.verifyToken(token, scope);
        await other.revokeToken(token, scope);
        await assert.rejects(first.verifyToken(token, scope), { status: 401 });
        await assert.rejects(first.revokeToken(token, scope), { status: 401 });
        const expired = await first.issueToken(scope);
        await client.query("UPDATE design_archive_upload_tokens SET expires_at = NOW() - INTERVAL '1 second'");
        await assert.rejects(other.verifyToken(expired, scope), { status: 401 });
        await assert.rejects(other.revokeToken(expired, scope), { status: 401 });
        const active = await other.issueToken(scope);
        const sibling = { ...scope, workspaceId: 'other' };
        const retained = await other.issueToken(sibling);
        await first.revokeMemberTokens(scope);
        await assert.rejects(other.verifyToken(active, scope), { status: 401 });
        await other.verifyToken(retained, sibling);
      } finally {
        await Promise.all(pools.map(pool => pool.end()));
      }
    } finally {
      await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await client.end();
    }
  });
