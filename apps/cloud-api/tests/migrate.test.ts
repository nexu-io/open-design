import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Client } from 'pg';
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
