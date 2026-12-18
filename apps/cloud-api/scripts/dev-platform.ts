/// <reference lib="esnext.disposable" />
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { platformBoundary } from '../src/auth/platform.js';
import { platformVerifier, type PlatformConfig } from '../src/auth/platform-assertion.js';
import { postgresSessions } from '../src/auth/session.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import { createCloudObservability } from '../src/observability/lens.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createMemoryShelf } from '../tests/helpers/memory-shelf.js';

const host = '127.0.0.1';

type DockerResult = { status: number | null; stdout: string; stderr: string; error?: Error; signal?: NodeJS.Signals | null };

function runDocker(args: string[], password: string): DockerResult {
  // pnpm can exit before its child on Ctrl+C. Keep Docker out of the
  // terminal process group so SIGHUP cannot interrupt container removal.
  const options = {
    encoding: 'utf8', detached: true, timeout: 30_000,
    env: { ...process.env, POSTGRES_PASSWORD: password },
  } as const;
  return spawnSync('docker', args, options);
}

export function postgres(cleanup: AsyncDisposableStack, run = runDocker) {
  const password = randomUUID();
  const docker = (...args: string[]) => {
    const result = run(args, password);
    if (result.signal) {
      const error = result.error ?? new Error(`docker ${args[0]} interrupted by ${result.signal}`);
      throw Object.assign(error, { signal: result.signal });
    }
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`docker ${args[0]} failed. Check local Docker and docker pull postgres:16.`);
    return result.stdout.trim();
  };
  const endpoint = (!process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST) ||
    docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
  if (!/^(unix|npipe):/.test(endpoint)) throw new Error('Use a local Docker socket for run platform');
  const name = 'od-design-' + randomUUID();
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    try {
      const args = ['rm', '-f', name];
      let result = run(args, password);
      // Closing the terminal immediately after Ctrl+C can signal a child
      // before it detaches. Retry that interrupted removal once.
      if (!result.error && result.signal && ['SIGHUP', 'SIGINT', 'SIGTERM'].includes(result.signal)) {
        result = run(args, password);
      }
      if (result.error) throw result.error;
      // Docker --rm may have already removed a stopped container.
      if (result.status !== 0 && !result.stderr.trim().endsWith('No such container: ' + name)) {
        throw new Error('Could not remove local PostgreSQL container ' + name);
      }
    } finally {
      process.off('exit', remove);
    }
  };
  try {
    docker('run', '--name', name, '--pull=never', '--rm', '-d', '-e', 'POSTGRES_PASSWORD',
      '--tmpfs', '/var/lib/postgresql/data', '-p', host + '::5432', 'postgres:16');
  } catch (error) {
    // The daemon may have created the container before the client lost its reply.
    const failure = error as NodeJS.ErrnoException & { signal?: NodeJS.Signals };
    if (failure.code === 'ETIMEDOUT' || failure.signal) {
      try { remove(); } catch { console.error('Check for leftover local PostgreSQL container ' + name); }
    }
    throw error;
  }
  process.once('exit', remove);
  cleanup.defer(remove);
  const address = docker('port', name, '5432/tcp');
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Expected loopback PostgreSQL');
  return 'postgresql://postgres:' + password + '@' + address + '/postgres';
}

async function migrateWhenReady(pool: Pool, signal: AbortSignal) {
  const deadline = Date.now() + 45_000;
  for (;;) {
    signal.throwIfAborted();
    const client = await pool.connect().catch(() => null);
    if (client) {
      try { await migrate(client); } finally { client.release(); }
      return;
    }
    if (Date.now() >= deadline) throw new Error('Timed out connecting to local PostgreSQL');
    await delay(250, undefined, { signal });
  }
}

export async function startDesign(origin: string, keys: PlatformConfig['keys'],
  cleanup: AsyncDisposableStack, signal: AbortSignal) {
  const env = { AUTH_MODE: 'oidc', DATABASE_URL: postgres(cleanup), AMR_API_INTERNAL_URL: 'https://amr.invalid',
    OPENDESIGN_INTERNAL_API_TOKEN: randomUUID(), APP_PUBLIC_ORIGIN: origin };
  const pool = new Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
  cleanup.defer(() => pool.end());
  await migrateWhenReady(pool, signal);
  const db = createPgDatabase(pool);
  const identity = { authUserId: 'subject', appUserId: 'alice', name: 'Local designer',
    email: 'alice@example.invalid', image: null, workspace: null, workspaces: [] };
  // Store one canonical mapping. The standalone session token is never used.
  const sessions = postgresSessions(env);
  try { await sessions.create(identity); } finally { await sessions.close(); }
  const workspace = { workspaceId: 'team', workspaceMemberId: 'member', workspaceType: 'team',
    workspaceName: 'Local studio', role: 'owner', effectiveWriteAccess: 'writable', lifecycleState: 'active' };
  const amr: typeof fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === '/api/internal/billing/summary/alice') return Response.json({ balanceUsd: '0', billingScopeVersion: 2 });
    if (url.pathname !== '/api/internal/identity/subject' || ![null, 'team'].includes(url.searchParams.get('workspaceId'))) {
      return Response.json({ error: 'workspace_not_found' }, { status: 404 });
    }
    return Response.json({ ...identity, workspace, workspaces: [workspace], active: true, status: 'active' });
  };
  const design = { db, integration: createDesignIntegration(env, db, amr), shelf: createMemoryShelf(),
    bindAuthorize: createRuntimeAuthorizer(env, db, amr), appPublicOrigin: origin };
  const used = new Set<string>();
  const verifier = platformVerifier({ partition: 'local', localOrigin: origin, keys }, async (key, ttl) => {
    if (used.has(key)) return false;
    used.add(key);
    setTimeout(() => used.delete(key), ttl * 1000).unref();
    return true;
  });
  const boundary = platformBoundary(env, design, verifier, amr);
  // Never inherit collector endpoints, credentials or analytics from the terminal.
  const observability = createCloudObservability({
    NODE_ENV: 'development', SENTRY_ENABLED: 'false', TRACERT_ENABLED: 'false',
  }, { accessLogs: false });
  cleanup.defer(async () => { await observability.shutdown(); });
  const app = createApp('https://preview.invalid', { postgres: undefined, redis: undefined, storage: undefined },
    design, undefined, observability, undefined, boundary);
  app.listen(0, host);
  cleanup.defer(() => app[Symbol.asyncDispose]());
  await once(app, 'listening');
  const address = app.address();
  if (!address || typeof address === 'string') throw new Error('Expected mounted Design listener');
  return 'http://' + host + ':' + address.port;
}

export async function seedDesign(origin: string, cookie: string, signal: AbortSignal) {
  const post = async (path: string, body: object) => {
    const response = await fetch(origin + '/api/design/api/design/' + path, {
      method: 'POST', headers: { cookie, origin, 'content-type': 'application/json',
        'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'member' },
      body: JSON.stringify({ ...body, requestId: randomUUID() }), redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) throw new Error('Local Design seed failed for ' + path + ' (HTTP ' + response.status + ')');
    return response.json();
  };
  const { projectId } = await post('workspaces/team/projects', {
    templateId: 'portfolio', title: 'Coastal notes', visibility: 'private',
  });
  const content = `<!doctype html><meta charset="utf-8"><title>Coastal notes</title>
<style>body{padding:8vw;background:#e7efec;color:#114654;font:18px system-ui}
h1{font:9vw Georgia;margin:10vh 0 2vh}small{letter-spacing:.18em}hr{border:1px solid #99b4ac}</style>
<small>FIELD NOTES / 01</small><h1>Coastal notes</h1><hr><p>At low tide the reef emerges.</p>`;
  await post('projects/' + projectId + '/snapshot', {
    workspaceId: 'team', expectedRevision: '1', puts: [{ path: 'index.html', content }],
  });
}
