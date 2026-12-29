import { readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import type { PoolClient } from 'pg';

const runCommand = promisify(execFile);

const directory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const migrationPrefixPattern = /^(\d+)(?:_|\.sql$)/;

export async function listMigrationFiles(dir = directory): Promise<string[]> {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  if (!files.length) throw new Error('No SQL migrations found');
  const seen = new Map<bigint, string>();
  for (const name of files) {
    const match = migrationPrefixPattern.exec(name);
    if (!match) {
      throw new Error(`Invalid migration filename (expected numeric prefix): ${name}`);
    }
    const sequence = BigInt(match[1]!);
    const existing = seen.get(sequence);
    if (existing) {
      throw new Error(`Duplicate migration sequence ${match[1]}: ${existing}, ${name}`);
    }
    seen.set(sequence, name);
  }
  return files;
}

// Freeze the legacy ledger at cutover. New Atlas files never extend this allowlist.
const legacyVersions = new Map([
  ['0001_init.sql', '20261201000001'],
  ['0002_auth_sessions.sql', '20261201000002'],
  ['0003_design_core.sql', '20261201000003'],
  ['0004_archive_upload_tokens.sql', '20261201000004'],
  ['0005_design_project_moves.sql', '20261201000005'],
  ['0006_pilot_runs.sql', '20261201000006'],
  ['0007_design_comments_preview_and_review.sql', '20261201000007'],
  ['0008_design_mcp_credentials.sql', '20261201000008'],
  ['0009_design_mcp_requests.sql', '20261201000009'],
  ['0010_design_mcp_usage.sql', '20261201000010'],
  ['0011_design_mcp_quarantine.sql', '20261201000011'],
  ['0012_design_platform_sessions.sql', '20261201000012'],
  ['0013_design_platform_member_removals.sql', '20261201000013'],
  ['0014_superagent_internal_support.sql', '20261201000014'],
  ['0015_public_share_shell_and_legacy_redirects.sql', '20261201000015'],
]);
const renames = new Map([
  ['0002_design_core.sql', '0003_design_core.sql'],
  ['0004_design_project_moves.sql', '0005_design_project_moves.sql'],
  ['0005_pilot_runs.sql', '0006_pilot_runs.sql'],
]);

export function legacyBaseline(receipts: string[]): string | undefined {
  const applied = new Set(receipts.map(name => {
    const version = legacyVersions.get(renames.get(name) ?? name);
    if (!version) throw new Error('Unknown opendesign migration: ' + name);
    return version;
  }));
  let latest: string | undefined;
  for (const version of legacyVersions.values()) {
    if (!applied.size) break;
    if (!applied.delete(version)) throw new Error('Gap in opendesign migrations at ' + version);
    latest = version;
  }
  return latest;
}

// A connected pg client may have a session-local search_path (isolated test schemas).
// Keep its lifetime with the caller and give Atlas its own connection.
async function clientTarget(client: Client | PoolClient) {
  const { rows: [row] } = await client.query('SELECT current_schema() AS schema');
  const schema: string = row.schema;
  if (!schema || !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Invalid migration schema');
  const { host, port, user, password, database, ssl } = client as Client;
  if (!user || !database || typeof ssl === 'object') throw new Error('Pass a PostgreSQL URL for custom credentials or TLS');
  const url = new URL('postgres://localhost');
  if (host.startsWith('/')) url.searchParams.set('host', host);
  else url.hostname = host.includes(':') ? '[' + host + ']' : host;
  url.port = String(port);
  url.username = encodeURIComponent(user);
  if (password) url.password = encodeURIComponent(password);
  url.pathname = '/' + encodeURIComponent(database);
  url.searchParams.set('sslmode', ssl ? 'verify-full' : 'disable');
  url.searchParams.set('search_path', schema);
  return { url, schema };
}

// Strip Node pg-connection-string-only parameters that Go lib/pq forwards as
// PostgreSQL server GUCs (e.g. `uselibpqcompat=true` fails with SQLSTATE 42704).
export function atlasConnectionUrl(url: URL): URL {
  const clean = new URL(url.href);
  for (const key of [...clean.searchParams.keys()]) {
    if (key.toLowerCase() === 'uselibpqcompat') clean.searchParams.delete(key);
  }
  return clean;
}

export async function migrate(input: string | Client | PoolClient, dir = directory, env: NodeJS.ProcessEnv = process.env) {
  await listMigrationFiles(dir);
  const { url, schema } = typeof input === 'string'
    ? { url: new URL(input), schema: 'public' } : await clientTarget(input);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Invalid PostgreSQL URL');
  // Atlas honors search_path in URLs but pg ignores it. Keep the caller's TLS parameters intact.
  if (typeof input === 'string' && url.searchParams.has('search_path')) {
    throw new Error('DATABASE_URL does not support search_path for migrations');
  }
  url.searchParams.set('lock_timeout', '5000');
  const atlasUrl = atlasConnectionUrl(url);
  const bootstrap = new Client({ connectionString: url.href, connectionTimeoutMillis: 10_000, lock_timeout: 5000 });
  const args = ['--dir', pathToFileURL(dir).href, '--url', atlasUrl.href, '--revisions-schema', schema];
  async function atlas(command: string, ...flags: string[]) {
    try {
      const { stdout } = await runCommand(env.ATLAS_BINARY ?? 'atlas', ['migrate', command, ...flags, ...args], {
        env: { ...env, ATLAS_NO_UPDATE_NOTIFIER: 'true' },
      });
      return stdout.trim();
    } catch (error) {
      // execFile errors include the full command line and database credentials.
      const { code, stderr, stdout } = error as { code?: string | number; stderr?: string; stdout?: string };
      const detail = (stderr?.trim() || stdout?.trim() || 'cannot run Atlas')
        .replaceAll(atlasUrl.href, '[database]')
        .replaceAll(url.href, '[database]')
        .replace(/postgres(?:ql)?:\/\/\S+/g, '[database]');
      throw new Error(`Atlas migrate ${command} failed (${code}): ${detail}`);
    }
  }

  let emptyLedger = false;
  const lock = 'opendesign.atlas.bootstrap';
  try {
    await bootstrap.connect();
    if (schema !== 'public') await bootstrap.query("SELECT set_config('search_path', $1, false)", [schema]);
    await bootstrap.query('SELECT pg_advisory_lock(hashtext($1))', [lock]);
    try {
      const exists = async (table: string) =>
        (await bootstrap.query('SELECT to_regclass($1) IS NOT NULL AS present', [table])).rows[0].present;
      // Atlas creates this table before its first revision commits. A retry may still need adoption.
      const revisions = schema + '.atlas_schema_revisions';
      const adopted = await exists(revisions) &&
        (await bootstrap.query(`SELECT EXISTS (SELECT 1 FROM ${revisions} LIMIT 1) AS adopted`)).rows[0].adopted;
      const ledger = schema + '.opendesign_schema_migrations';
      if (!adopted && await exists(ledger)) {
        const { rows } = await bootstrap.query<{ version: string }>(`SELECT version FROM ${ledger}`);
        const version = legacyBaseline(rows.map(row => row.version));
        if (version) await atlas('set', version);
        else emptyLedger = true;
      }
    } finally {
      await bootstrap.query('SELECT pg_advisory_unlock(hashtext($1))', [lock]);
    }
  } finally {
    await bootstrap.end();
  }

  // The legacy table alone makes an otherwise empty database dirty to Atlas.
  const names = await atlas('apply', '--tx-mode', 'file', '--lock-timeout', '5s',
    ...(emptyLedger ? ['--allow-dirty'] : []), '--format',
    '{{ if .Error }}{{ .Error }}{{ else }}{{ range .Applied }}{{ println .Name }}{{ end }}{{ end }}');
  return names ? names.split('\n') : [];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  console.log('Applied migrations', await migrate(connectionString));
}
