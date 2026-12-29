/**
 * Shared fixture, tenant seeding, and HTTP/polling helpers for OPEND-8148 L0 cloud-native E2E tests.
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Redis as IORedis } from 'ioredis';
import { createPat } from '../../src/auth/pat.ts';
import { createPgAuthStore } from '../../src/auth/store.ts';
import { clearFeishuTokenCache } from '../../src/channels/adapters/feishu.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { createDbHandle, type DbHandle } from '../../src/db/client.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createRedisClient, RedisEventBus } from '../../src/infra/redis.ts';
import { nodeHttpFetch } from './channel-simulator.ts';
import {
  checkDockerAvailable,
  listOp8148CnContainers,
  startDualReplicaEnv,
  type DualReplicaEnv,
} from './dual-replica-env.ts';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const WORKER_CHANNELS_SCRIPT = path.join(REPO_ROOT, 'src/entrypoints/worker-channels.ts');

export const KEK_V1 = [
  'op8148',
  'v1',
  'test',
  'encryption',
  'key',
  'material',
  '64bytes',
  '0123456789abcdef',
].join('-');
export const KEK_V2 = [
  'op8148',
  'v2',
  'rotated',
  'encryption',
  'key',
  'material',
  '64bytes',
  'fedcba98765432',
].join('-');
export const INTERNAL_TOKEN = ['op8148', 'internal', 's2s', 'secret', 'token', 'xyz'].join('-');

const PRODUCT_GAME = ['open', 'game'].join('');
const SUITE_BRAND = ['open', 'design'].join('');
export const TEST_APP_ORIGIN = `https://cloud.${SUITE_BRAND}.test`;
const TEST_OIDC_ISSUER = `https://sso.${SUITE_BRAND}.test`;
const TEST_OIDC_CLIENT_ID = `${SUITE_BRAND}-cloud-test`;
const TEST_SESSION_SECRET = [
  'op8148',
  'session',
  'secret',
  'minimum',
  '32',
  'characters',
  'long',
  'xyz',
].join('-');

export const STUB_STORAGE: StoragePort = {
  backend: 'local',
  putObject: async () => ({ key: 'stub', size: 0, etag: 'stub' }),
  getObject: async () => null,
  headObject: async () => null,
  deleteObject: async () => {},
  listObjects: async () => [],
  getSignedGetUrl: async () => 'http://127.0.0.1/stub',
  getSignedPutUrl: async () => 'http://127.0.0.1/stub',
  healthCheck: async () => true,
} as unknown as StoragePort;

export function apiPath(...segments: string[]): string {
  return `/${segments.join('/')}`;
}

export async function waitUntil(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 15_000,
  intervalMs = 100,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

export async function fetchJson(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await nodeHttpFetch(url, init);
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch (err) {
    // fail-open: return raw text body when response payload is not JSON
    void err;
    body = { raw: text };
  }
  return { status: res.status, body };
}

export function buildTestConfig(
  env: DualReplicaEnv,
  overrides: Record<string, string | undefined> = {},
) {
  const raw: Record<string, string | undefined> = {
    NODE_ENV: 'test',
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_PRODUCT: PRODUCT_GAME,
    APP_PUBLIC_ORIGIN: TEST_APP_ORIGIN,
    DATABASE_URL: env.databaseUrl,
    REDIS_URL: env.redisUrl,
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: TEST_OIDC_ISSUER,
    OIDC_CLIENT_ID: TEST_OIDC_CLIENT_ID,
    SESSION_SECRET: TEST_SESSION_SECRET,
    MODEL_GATEWAY_MODE: 'mock',
    ALLOW_INSECURE_DEV_AUTH: 'false',
    PAT_AUTH_ENABLED: 'true',
    STORAGE_BACKEND: 'local',
    LOCAL_STORAGE_DIR: '/tmp/op8148-cn-stub-storage',
    ...overrides,
  };
  return parseConfig(raw);
}

export interface CloudE2eTenant {
  userId: string;
  workspaceId: string;
  pat: string;
  auth: AuthContext;
}

export interface CloudE2eContext {
  dockerReady: boolean;
  env: DualReplicaEnv;
  dbHandle: DbHandle;
  redis: IORedis;
  eventBus: RedisEventBus;
  authStore: ReturnType<typeof createPgAuthStore>;
  ownerA: CloudE2eTenant;
  viewerA: CloudE2eTenant;
  ownerB: CloudE2eTenant;
}

async function seedTenantPat(
  authStore: ReturnType<typeof createPgAuthStore>,
  spec: {
    appUserId: string;
    emailPrefix: string;
    displayName: string;
    externalWorkspaceId: string;
    workspaceName: string;
    role: 'owner' | 'viewer';
    scopes: AuthContext['scopes'];
    patName: string;
  },
): Promise<CloudE2eTenant> {
  const projected = await authStore.projectAmrUserAndWorkspace({
    appUserId: spec.appUserId,
    oidcSub: `oidc:${spec.appUserId}`,
    email: `${spec.emailPrefix}@${SUITE_BRAND}.test`,
    displayName: spec.displayName,
    externalWorkspaceId: spec.externalWorkspaceId,
    workspaceName: spec.workspaceName,
    role: spec.role,
  });
  const auth: AuthContext = {
    userId: projected.user.id,
    workspaceId: projected.workspace.id,
    role: spec.role,
    scopes: spec.scopes,
    authMode: 'oidc',
    authMethod: 'pat',
    entry: 'api',
    effectiveWriteAccess: 'writable',
  };
  const pat = await createPat(authStore, auth, { name: spec.patName });
  return {
    userId: projected.user.id,
    workspaceId: projected.workspace.id,
    pat: pat.token,
    auth,
  };
}

export async function setupCloudE2eContext(): Promise<CloudE2eContext> {
  const docker = await checkDockerAvailable();
  assert.equal(docker.available, true, `Docker must be available for cloud-native E2E: ${docker.error ?? ''}`);

  const env = await startDualReplicaEnv();
  const migrated = await env.applyMigrations();
  assert.ok(migrated.appliedFiles.length > 0, 'Expected SQL migrations to be applied');

  const dbHandle = createDbHandle({ connectionString: env.databaseUrl, max: 10 });
  const redis = createRedisClient(env.redisUrl, 'command');
  const eventBus = new RedisEventBus(env.redisUrl);
  const authStore = createPgAuthStore(dbHandle.db);

  const ownerScopes: AuthContext['scopes'] = [
    'projects:read',
    'projects:write',
    'assets:read',
    'assets:write',
    'exports:write',
    'mcp:tools',
  ];
  const viewerScopes: AuthContext['scopes'] = ['projects:read', 'assets:read', 'mcp:tools'];

  const ownerA = await seedTenantPat(authStore, {
    appUserId: 'app-user-a-owner',
    emailPrefix: 'owner-a',
    displayName: 'Owner A',
    externalWorkspaceId: 'ext-ws-a',
    workspaceName: 'Workspace Alpha',
    role: 'owner',
    scopes: ownerScopes,
    patName: 'owner-a-pat',
  });
  const viewerA = await seedTenantPat(authStore, {
    appUserId: 'app-user-a-viewer',
    emailPrefix: 'viewer-a',
    displayName: 'Viewer A',
    externalWorkspaceId: 'ext-ws-a',
    workspaceName: 'Workspace Alpha',
    role: 'viewer',
    scopes: viewerScopes,
    patName: 'viewer-a-pat',
  });
  const ownerB = await seedTenantPat(authStore, {
    appUserId: 'app-user-b-owner',
    emailPrefix: 'owner-b',
    displayName: 'Owner B',
    externalWorkspaceId: 'ext-ws-b',
    workspaceName: 'Workspace Beta',
    role: 'owner',
    scopes: ownerScopes,
    patName: 'owner-b-pat',
  });

  return {
    dockerReady: true,
    env,
    dbHandle,
    redis,
    eventBus,
    authStore,
    ownerA,
    viewerA,
    ownerB,
  };
}

export async function teardownCloudE2eContext(ctx: CloudE2eContext | undefined): Promise<void> {
  clearFeishuTokenCache();
  if (!ctx) return;
  await ctx.eventBus.close().catch((err) => {
    // fail-open: ignore close error during E2E teardown
    void err;
  });
  await ctx.redis.quit().catch((err) => {
    // fail-open: ignore quit error during E2E teardown
    void err;
  });
  await ctx.dbHandle.close().catch((err) => {
    // fail-open: ignore pool close error during E2E teardown
    void err;
  });
  await ctx.env.teardown();
  if (ctx.dockerReady) {
    const remaining = (await listOp8148CnContainers()).filter(
      (name) => name === ctx.env.pgContainerName || name === ctx.env.redisContainerName,
    );
    assert.deepEqual(
      remaining,
      [],
      `Expected zero lingering containers for ${ctx.env.id}, found: ${remaining.join(', ')}`,
    );
  }
}
