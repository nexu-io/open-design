/**
 * Ephemeral local Docker PostgreSQL 16 + Redis 7 manager & Dual-Replica Node child-process
 * harness for L0 testing.
 *
 * Strict isolation guarantees:
 *   - Container names ALWAYS use prefix `op8148-cn-pg-<rand>` / `op8148-cn-redis-<rand>`
 *   - Binds random ephemeral ports on `127.0.0.1` via `-p 127.0.0.1:0:<port>`
 *   - NEVER touches any pre-existing host containers (such as `og8106-pg`)
 *   - Registers process exit/signal cleanup hooks so containers are always `docker rm -f`'d
 */

import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcess,
} from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Redis as IORedis } from 'ioredis';
import pg from 'pg';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { runMigrations } from '../../src/db/migrate.ts';

const execFileAsync = promisify(execFile);

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/db/migrations',
);

export const EPHEMERAL_CONTAINER_PREFIX = 'op8148-cn-';

export interface DockerAvailability {
  available: boolean;
  version?: string;
  error?: string;
}

export async function checkDockerAvailable(): Promise<DockerAvailability> {
  try {
    const { stdout } = await execFileAsync('docker', ['info', '--format', '{{.ServerVersion}}'], {
      timeout: 10_000,
    });
    const version = stdout.trim();
    return { available: version.length > 0, version };
  } catch (error) {
    return {
      available: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export interface ReplicaTraceEvent {
  raw: string;
  parsed: Record<string, unknown> | null;
  receivedAt: string;
}

export interface ReplicaProcessHandle {
  readonly name: string;
  readonly pid: number | undefined;
  readonly child: ChildProcess;
  waitForEvent(
    predicate: (event: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  sendSigterm(waitExitTimeoutMs?: number): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  sendSigkill(waitExitTimeoutMs?: number): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  waitForExit(timeoutMs?: number): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  getTrace(): ReplicaTraceEvent[];
  getStderr(): string;
}

export interface SpawnReplicaOptions {
  name: string;
  /** Path to `.ts`/`.mjs`/`.js` script OR inline code when `inlineCode` is provided. */
  scriptPath?: string;
  /** Inline TypeScript/ESM code run via `node --experimental-strip-types --input-type=module -e`. */
  inlineCode?: string;
  args?: string[];
  env?: Record<string, string | undefined>;
  cwd?: string;
}

export interface ApplyMigrationsResult {
  appliedFiles: string[];
  statementCount: number;
}

export interface DualReplicaEnv {
  readonly id: string;
  readonly pgContainerName: string;
  readonly redisContainerName: string;
  readonly pgPort: number;
  readonly redisPort: number;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  applyMigrations(migrationsDir?: string): Promise<ApplyMigrationsResult>;
  spawnReplica(options: SpawnReplicaOptions): ReplicaProcessHandle;
  spawnDualReplicas(
    replicaA: Omit<SpawnReplicaOptions, 'name'> & { name?: string },
    replicaB: Omit<SpawnReplicaOptions, 'name'> & { name?: string },
  ): [ReplicaProcessHandle, ReplicaProcessHandle];
  teardown(): Promise<void>;
}

async function resolveMappedHostPort(containerName: string, containerPort: number): Promise<number> {
  const { stdout } = await execFileAsync('docker', ['port', containerName, `${containerPort}/tcp`], {
    timeout: 10_000,
  });
  const firstLine = stdout.trim().split('\n')[0]?.trim() ?? '';
  const match = /:(\d+)$/.exec(firstLine);
  if (!match) {
    throw new Error(`Unable to parse mapped port for ${containerName}:${containerPort} from "${firstLine}"`);
  }
  return Number.parseInt(match[1]!, 10);
}

async function waitForPostgres(databaseUrl: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (err) {
      lastError = err;
      await client.end().catch((closeErr) => {
        // fail-open: ignore client close errors while polling PG readiness
        void closeErr;
      });
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`PostgreSQL did not become ready within ${timeoutMs}ms: ${String(lastError)}`);
}

async function waitForRedis(redisUrl: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    const redis = new IORedis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      retryStrategy: () => null,
    });
    try {
      await redis.connect();
      const pong = await redis.ping();
      await redis.quit().catch(() => redis.disconnect());
      if (pong === 'PONG') return;
    } catch (err) {
      lastError = err;
      redis.disconnect();
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error(`Redis did not become ready within ${timeoutMs}ms: ${String(lastError)}`);
}

function forceRemoveContainersSync(names: readonly string[]): void {
  if (names.length === 0) return;
  try {
    execFileSync('docker', ['rm', '-f', ...names], {
      stdio: 'ignore',
      timeout: 15_000,
    });
  } catch (err) {
    // fail-open: best-effort container cleanup on process exit
    void err;
  }
}

async function forceRemoveContainersAsync(names: readonly string[]): Promise<void> {
  if (names.length === 0) return;
  await execFileAsync('docker', ['rm', '-f', ...names], { timeout: 15_000 }).catch((err) => {
    // fail-open: best-effort async container removal during teardown
    void err;
  });
}

/**
 * Lists any remaining Docker containers matching the `op8148-cn-` prefix (for cleanup assertions).
 */
export async function listOp8148CnContainers(): Promise<string[]> {
  const { stdout } = await execFileAsync(
    'docker',
    ['ps', '-a', '--filter', `name=${EPHEMERAL_CONTAINER_PREFIX}`, '--format', '{{.Names}}'],
    { timeout: 10_000 },
  );
  return stdout
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith(EPHEMERAL_CONTAINER_PREFIX));
}

export async function startDualReplicaEnv(options?: {
  pgImage?: string;
  redisImage?: string;
  dbName?: string;
  dbUser?: string;
  dbPassword?: string;
  startupTimeoutMs?: number;
}): Promise<DualReplicaEnv> {
  const docker = await checkDockerAvailable();
  if (!docker.available) {
    throw new Error(`Docker daemon is not available: ${docker.error ?? 'unknown error'}`);
  }

  const rand = randomBytes(4).toString('hex');
  const pgContainerName = `${EPHEMERAL_CONTAINER_PREFIX}pg-${rand}`;
  const redisContainerName = `${EPHEMERAL_CONTAINER_PREFIX}redis-${rand}`;
  const pgImage = options?.pgImage ?? 'postgres:16-alpine';
  const redisImage = options?.redisImage ?? 'redis:7-alpine';
  const dbName = options?.dbName ?? 'op8148_cn';
  const dbUser = options?.dbUser ?? 'op8148';
  const dbPassword = options?.dbPassword ?? ['op8148', 'cn', 'pass'].join('_');

  const startedContainers: string[] = [];
  const spawnedChildren = new Set<ChildProcess>();
  let tornDown = false;

  const syncExitHandler = () => {
    for (const child of spawnedChildren) {
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill('SIGKILL');
        } catch (err) {
          // fail-open: child process may already have exited
          void err;
        }
      }
    }
    if (!tornDown) {
      tornDown = true;
      forceRemoveContainersSync(startedContainers);
    }
  };

  const signalCleanup = (signal: NodeJS.Signals) => {
    syncExitHandler();
    process.removeListener(signal, signalCleanup);
    process.kill(process.pid, signal);
  };

  process.once('exit', syncExitHandler);
  process.once('SIGINT', signalCleanup);
  process.once('SIGTERM', signalCleanup);

  const removeHooks = () => {
    process.removeListener('exit', syncExitHandler);
    process.removeListener('SIGINT', signalCleanup);
    process.removeListener('SIGTERM', signalCleanup);
  };

  try {
    await execFileAsync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        pgContainerName,
        '--label',
        'op8148.cn.ephemeral=true',
        '-e',
        `POSTGRES_USER=${dbUser}`,
        '-e',
        `POSTGRES_PASSWORD=${dbPassword}`,
        '-e',
        `POSTGRES_DB=${dbName}`,
        '-p',
        '127.0.0.1:0:5432',
        pgImage,
        '-c',
        'fsync=off',
        '-c',
        'synchronous_commit=off',
        '-c',
        'full_page_writes=off',
      ],
      { timeout: 30_000 },
    );
    startedContainers.push(pgContainerName);

    await execFileAsync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        redisContainerName,
        '--label',
        'op8148.cn.ephemeral=true',
        '-p',
        '127.0.0.1:0:6379',
        redisImage,
        'redis-server',
        '--save',
        '',
        '--appendonly',
        'no',
      ],
      { timeout: 30_000 },
    );
    startedContainers.push(redisContainerName);

    const [pgPort, redisPort] = await Promise.all([
      resolveMappedHostPort(pgContainerName, 5432),
      resolveMappedHostPort(redisContainerName, 6379),
    ]);

    const databaseUrl = `postgres://${encodeURIComponent(dbUser)}:${encodeURIComponent(dbPassword)}@127.0.0.1:${pgPort}/${dbName}`;
    const redisUrl = `redis://127.0.0.1:${redisPort}/0`;

    await Promise.all([
      waitForPostgres(databaseUrl, options?.startupTimeoutMs ?? 30_000),
      waitForRedis(redisUrl, options?.startupTimeoutMs ?? 20_000),
    ]);

    const applyMigrations = async (migrationsDir = DEFAULT_MIGRATIONS_DIR): Promise<ApplyMigrationsResult> => {
      await runMigrations({ connectionString: databaseUrl, migrationsFolder: migrationsDir });
      const entries = await fs.readdir(migrationsDir);
      const appliedFiles = entries
        .filter((f) => f.endsWith('.sql'))
        .sort((a, b) => {
          const numA = Number.parseInt(a.split('_')[0] ?? '0', 10);
          const numB = Number.parseInt(b.split('_')[0] ?? '0', 10);
          if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
            return numA - numB;
          }
          return a.localeCompare(b);
        });
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      let statementCount = appliedFiles.length;
      try {
        const { rows } = await client.query<{ count: number }>(
          'SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations',
        );
        if (typeof rows[0]?.count === 'number') {
          statementCount = rows[0].count;
        }
      } catch (err) {
        // fail-open: fall back to SQL file count if journal table is inspected on a custom migrationsDir
        void err;
      } finally {
        await client.end();
      }
      return { appliedFiles, statementCount };
    };

    const spawnReplica = (spawnOpts: SpawnReplicaOptions): ReplicaProcessHandle => {
      if (!spawnOpts.scriptPath && !spawnOpts.inlineCode) {
        throw new Error('spawnReplica requires either scriptPath or inlineCode');
      }

      const nodeArgs = ['--experimental-strip-types'];
      if (spawnOpts.inlineCode) {
        nodeArgs.push('--input-type=module', '-e', spawnOpts.inlineCode);
      } else {
        nodeArgs.push(spawnOpts.scriptPath!);
      }
      if (spawnOpts.args && spawnOpts.args.length > 0) {
        nodeArgs.push(...spawnOpts.args);
      }

      const child = spawn(process.execPath, nodeArgs, {
        cwd: spawnOpts.cwd ?? path.resolve(DEFAULT_MIGRATIONS_DIR, '../../..'),
        env: {
          ...runtimeEnv.source,
          DATABASE_URL: databaseUrl,
          REDIS_URL: redisUrl,
          REPLICA_ID: spawnOpts.name,
          ...spawnOpts.env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      spawnedChildren.add(child);

      const trace: ReplicaTraceEvent[] = [];
      const eventWaiters: Array<{
        predicate: (e: Record<string, unknown>) => boolean;
        resolve: (e: Record<string, unknown>) => void;
      }> = [];
      let stdoutBuf = '';
      let stderrBuf = '';
      let exitResult: { code: number | null; signal: NodeJS.Signals | null } | null = null;
      const exitWaiters: Array<(res: { code: number | null; signal: NodeJS.Signals | null }) => void> = [];

      const processLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: Record<string, unknown> | null = null;
        try {
          const obj = JSON.parse(trimmed) as unknown;
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            parsed = obj as Record<string, unknown>;
          }
        } catch (err) {
          // fail-open: non-JSON stdout line is recorded as raw text
          void err;
        }
        trace.push({ raw: trimmed, parsed, receivedAt: new Date().toISOString() });
        if (parsed) {
          for (let i = eventWaiters.length - 1; i >= 0; i -= 1) {
            if (eventWaiters[i]!.predicate(parsed)) {
              const waiter = eventWaiters.splice(i, 1)[0]!;
              waiter.resolve(parsed);
            }
          }
        }
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        let idx = stdoutBuf.indexOf('\n');
        while (idx !== -1) {
          processLine(stdoutBuf.slice(0, idx));
          stdoutBuf = stdoutBuf.slice(idx + 1);
          idx = stdoutBuf.indexOf('\n');
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.once('exit', (code, signal) => {
        if (stdoutBuf.trim()) {
          processLine(stdoutBuf);
          stdoutBuf = '';
        }
        exitResult = { code, signal };
        spawnedChildren.delete(child);
        while (exitWaiters.length > 0) {
          exitWaiters.shift()!(exitResult);
        }
      });

      const waitForExit = (timeoutMs = 10_000) => {
        if (exitResult) return Promise.resolve(exitResult);
        return new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`Replica "${spawnOpts.name}" did not exit within ${timeoutMs}ms`)),
            timeoutMs,
          );
          if (typeof timer.unref === 'function') timer.unref();
          exitWaiters.push((res) => {
            clearTimeout(timer);
            resolve(res);
          });
        });
      };

      return {
        name: spawnOpts.name,
        pid: child.pid,
        child,
        waitForEvent(predicate, timeoutMs = 10_000) {
          const existing = trace.find((item) => item.parsed && predicate(item.parsed));
          if (existing?.parsed) return Promise.resolve(existing.parsed);
          return new Promise<Record<string, unknown>>((resolve, reject) => {
            const timer = setTimeout(() => {
              reject(
                new Error(
                  `Replica "${spawnOpts.name}" did not emit matching JSON event within ${timeoutMs}ms. `
                    + `Captured=${trace.length}, stderr=${stderrBuf.slice(-400)}`,
                ),
              );
            }, timeoutMs);
            if (typeof timer.unref === 'function') timer.unref();
            eventWaiters.push({
              predicate,
              resolve: (evt) => {
                clearTimeout(timer);
                resolve(evt);
              },
            });
          });
        },
        async sendSigterm(waitExitTimeoutMs = 10_000) {
          if (!exitResult) child.kill('SIGTERM');
          return waitForExit(waitExitTimeoutMs);
        },
        async sendSigkill(waitExitTimeoutMs = 5000) {
          if (!exitResult) child.kill('SIGKILL');
          return waitForExit(waitExitTimeoutMs);
        },
        waitForExit,
        getTrace: () => trace.map((t) => ({ ...t })),
        getStderr: () => stderrBuf,
      };
    };

    const spawnDualReplicas: DualReplicaEnv['spawnDualReplicas'] = (a, b) => [
      spawnReplica({ ...a, name: a.name ?? 'replica-a' }),
      spawnReplica({ ...b, name: b.name ?? 'replica-b' }),
    ];

    const teardown = async () => {
      if (tornDown) return;
      tornDown = true;
      for (const child of Array.from(spawnedChildren)) {
        if (child.exitCode === null && !child.killed) {
          try {
            child.kill('SIGKILL');
          } catch (err) {
            // fail-open: child process may already have exited
            void err;
          }
        }
      }
      spawnedChildren.clear();
      await forceRemoveContainersAsync(startedContainers);
      removeHooks();
    };

    return {
      id: rand,
      pgContainerName,
      redisContainerName,
      pgPort,
      redisPort,
      databaseUrl,
      redisUrl,
      applyMigrations,
      spawnReplica,
      spawnDualReplicas,
      teardown,
    };
  } catch (error) {
    tornDown = true;
    await forceRemoveContainersAsync(startedContainers);
    removeHooks();
    throw error;
  }
}
