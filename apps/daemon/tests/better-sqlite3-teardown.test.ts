import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const daemonRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let scratch: string | null = null;

afterEach(() => {
  if (scratch != null) rmSync(scratch, { force: true, recursive: true });
  scratch = null;
});

describe('daemon sqlite runtime', () => {
  // issue #6462: better-sqlite3 12.x is a node::ObjectWrap addon. Node 24.19
  // added cleanup hooks to ObjectWrap (nodejs/node#63642), so a Statement
  // destructor that runs during environment teardown removes a hook against a
  // destroyed environment and aborts the daemon:
  //   void node::RemoveEnvironmentCleanupHook(...) at ../src/api/hooks.cc:142
  //   Assertion failed: (env) != nullptr
  // 13.x is the N-API rewrite, so the addon never takes that path. Pinning Node
  // instead only moves the abort to the next runtime that resolves to 24.19+.
  it('pins an N-API better-sqlite3 (>= 13) so teardown cannot abort the daemon', () => {
    const pkg = JSON.parse(readFileSync(path.join(daemonRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const pinned = pkg.dependencies?.['better-sqlite3'];
    expect(pinned, 'apps/daemon/package.json must declare better-sqlite3').toBeTruthy();
    const major = Number.parseInt(String(pinned).split('.')[0] ?? '', 10);
    expect(
      major,
      `better-sqlite3 ${pinned} is a node::ObjectWrap addon; Node 24.19.x aborts it ` +
        'during teardown (issue #6462). Upgrade to the N-API line (>= 13).',
    ).toBeGreaterThanOrEqual(13);
  });

  it('opens, queries, and exits a database without a native abort', () => {
    scratch = mkdtempSync(path.join(os.tmpdir(), 'od-bs3-teardown-'));
    const script = path.join(scratch, 'probe.cjs');
    // Mirrors the daemon: open the database, prepare statements, query, and let
    // the process exit without closing it (the daemon never calls closeDatabase
    // on shutdown). The abort in #6462 is a teardown race, so it does not fire
    // on every exit; this keeps the shutdown path itself under test and fails
    // loudly if a future addon build aborts there.
    writeFileSync(
      script,
      [
        'const Database = require(process.env.OD_BS3_ENTRY);',
        'const db = new Database(process.env.OD_BS3_DB);',
        `db.pragma('journal_mode = WAL');`,
        `db.pragma('foreign_keys = ON');`,
        `db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, body TEXT)');`,
        `const insert = db.prepare('INSERT INTO t (id, body) VALUES (?, ?)');`,
        `const select = db.prepare('SELECT id, body FROM t WHERE id = ?');`,
        `for (let i = 0; i < 100; i += 1) insert.run(String(i), 'x'.repeat(64));`,
        `for (let i = 0; i < 100; i += 1) select.get(String(i));`,
      ].join('\n'),
    );

    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        OD_BS3_DB: path.join(scratch, 'probe.sqlite'),
        OD_BS3_ENTRY: require.resolve('better-sqlite3'),
      },
    });

    expect(result.signal, result.stderr).toBeNull();
    expect(result.status, result.stderr).toBe(0);
  });
});
