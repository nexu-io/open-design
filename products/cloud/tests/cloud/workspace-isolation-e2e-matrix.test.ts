import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { createAuthMiddleware, type AuthEnv } from '../../src/auth/middleware.ts';
import { createBrowserSession, SESSION_COOKIE_NAME } from '../../src/auth/session.ts';
import { createPgAuthStore, roleAllowedScopes } from '../../src/auth/store.ts';
import {
  hasMinRole,
  hasScope,
  isWorkspaceWritable,
  type AuthContext,
  type EffectiveWriteAccess,
  type WorkspaceRole,
} from '../../src/contracts/auth.ts';
import { GAME_RECEIPT_CONFLICT, GAME_SAVE_CONFLICT } from '../../src/contracts/game-store.ts';
import type {
  HeadObjectResult,
  ObjectStreamResult,
  PresignGetOptions,
  PresignPutOptions,
  StoragePort,
} from '../../src/contracts/storage.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { asInsert } from '../../src/db/helpers.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { assetVersions, assets, catalogTemplateFiles, catalogTemplates, workspaceBlobs } from '../../src/db/schema/blobs-assets.ts';
import { workspaceMembers } from '../../src/db/schema/auth.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { workspaceBlobKey } from '../../src/infra/storage.ts';
import { createPgImportAssetsStore } from '../../src/mcp/import-assets.ts';
import { createAccountRoutes } from '../../src/routes/account.ts';
import { createAssetRoutes } from '../../src/routes/assets.ts';
import { createProjectsRouter } from '../../src/routes/projects.ts';
import { createPgConversationStores } from '../../src/services/agent-conversations.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { AssetNamesService } from '../../src/services/asset-names-service.ts';
import { CatalogService } from '../../src/services/catalog-service.ts';
import { createCloudLibraryBridge } from '../../src/services/cloud-scenario-bridge.ts';
import { ProjectArchiveService } from '../../src/services/project-archive-service.ts';
import { createPgGameStores } from '../../src/services/game-stores.ts';
import type { PlatformModelGateway } from '../../src/services/model-gateway.ts';
import { ProjectFilesService } from '../../src/services/project-files-service.ts';
import { VersionHistoryService } from '../../src/services/version-history-service.ts';
import { WorkRoundsService } from '../../src/services/work-rounds-service.ts';
import { WorkspaceService } from '../../src/services/workspace-service.ts';

class InMemoryStorage implements StoragePort {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async putObject(
    key: string,
    body: Buffer | Uint8Array | Readable | string,
    contentType: string,
  ): Promise<void> {
    let buf: Buffer;
    if (Buffer.isBuffer(body)) buf = Buffer.from(body);
    else if (typeof body === 'string') buf = Buffer.from(body, 'utf8');
    else if (body instanceof Uint8Array) buf = Buffer.from(body);
    else {
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      buf = Buffer.concat(chunks);
    }
    this.objects.set(key, { body: buf, contentType });
  }

  async putBlobIfAbsent(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<{ uploaded: boolean }> {
    if (this.objects.has(key)) return { uploaded: false };
    this.objects.set(key, { body: Buffer.from(body), contentType });
    return { uploaded: true };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const found = this.objects.get(key);
    if (!found) throw new Error(`NoSuchKey: ${key}`);
    return Buffer.from(found.body);
  }

  async getObjectStream(key: string): Promise<ObjectStreamResult> {
    const buf = await this.getObjectBuffer(key);
    return { stream: Readable.from([buf]), contentLength: buf.byteLength };
  }

  async headObject(key: string): Promise<HeadObjectResult | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    const sha = createHash('sha256').update(found.body).digest('hex');
    return { contentLength: found.body.byteLength, contentType: found.contentType, etag: `"${sha}"` };
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deletePrefix(prefix: string): Promise<number> {
    let n = 0;
    for (const k of [...this.objects.keys()]) {
      if (k.startsWith(prefix)) {
        this.objects.delete(k);
        n++;
      }
    }
    return n;
  }

  async presignPut(key: string, _opts: PresignPutOptions): Promise<string> {
    return `https://s3.local.test/${encodeURIComponent(key)}?sig=put`;
  }

  async presignGet(key: string, opts?: PresignGetOptions): Promise<string> {
    const ct = opts?.responseContentType ? `&ct=${encodeURIComponent(opts.responseContentType)}` : '';
    return `https://s3.local.test/${encodeURIComponent(key)}?sig=get${ct}`;
  }

  async ensureBucketAndCors(): Promise<void> {}
}

function makeKvCache() {
  const map = new Map<string, string>();
  return {
    map,
    async get(key: string) {
      return map.get(key) ?? null;
    },
    async set(key: string, value: string, _ttlSec: number) {
      map.set(key, value);
    },
    async del(key: string) {
      map.delete(key);
    },
  };
}

function buildTestConfig(connectionString: string) {
  return parseConfig({
    NODE_ENV: 'test',
    APP_PRODUCT: 'opengame',
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_TRACKING_ENV: 'test',
    MODEL_GATEWAY_MODE: 'mock',
    AUTH_MODE: 'oidc',
    DATABASE_URL: connectionString,
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    APP_PUBLIC_ORIGIN: 'https://studio.example.test',
    OIDC_ISSUER: 'https://auth.example.test',
    OIDC_CLIENT_ID: 'studio-client',
    OIDC_CLIENT_SECRET: 'oidc-secret-test',
    OIDC_REDIRECT_URI: 'https://studio.example.test/auth/callback',
    OPENDESIGN_API_URL: 'https://amr.example.test',
    OPENDESIGN_INTERNAL_API_TOKEN: 'internal-secret-token-for-tests',
    OPENDESIGN_CONSOLE_URL: 'https://console.example.test',
    SESSION_SECRET: 's'.repeat(64),
    PAT_AUTH_ENABLED: 'true',
  });
}

function makeActorAuth(params: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  workspaceType: 'personal' | 'team';
  effectiveWriteAccess?: EffectiveWriteAccess;
  externalWorkspaceId?: string;
}): AuthContext {
  const effectiveWriteAccess: EffectiveWriteAccess =
    params.effectiveWriteAccess ?? (params.role === 'viewer' ? 'read_only' : 'writable');
  const ceiling: WorkspaceRole = effectiveWriteAccess === 'writable' ? params.role : 'viewer';
  return {
    authMode: 'oidc',
    authMethod: 'session_cookie',
    userId: params.userId,
    workspaceId: params.workspaceId,
    role: params.role,
    scopes: [...roleAllowedScopes(ceiling)],
    workspaceType: params.workspaceType,
    effectiveWriteAccess,
    ...(effectiveWriteAccess !== 'writable' ? { writeAccessBlockedReason: 'workspace_read_only' as const } : {}),
    externalWorkspaceId: params.externalWorkspaceId ?? `ext-${params.workspaceId.slice(0, 8)}`,
    displayName: `User ${params.userId.slice(0, 6)}`,
  };
}

const DB_URL = process.env.OPENMOTION_TEST_DATABASE_URL;

test(
  'E2E Matrix 1 (M0 / Reviews #01-#02-#09): live-PG AMR sync, concurrent double-refresh idempotency, cross-tab CAS 409, read-only team, hot-cache revocation & AMR 503 fail-closed',
  { skip: !DB_URL },
  async () => {
    await runMigrations({ connectionString: DB_URL! });
    const handle = createDbHandle({ connectionString: DB_URL! });
    try {
      const store = createPgAuthStore(handle.db);
      const cache = makeKvCache();
      const config = buildTestConfig(DB_URL!);

      const authUserId = `amr-u-${randomUUID()}`;
      const appUserId = `app-u-${randomUUID()}`;
      const personalExtId = `ws_p_${randomUUID().slice(0, 8)}`;
      const writableTeamExtId = `ws_tw_${randomUUID().slice(0, 8)}`;
      const readOnlyTeamExtId = `ws_tro_${randomUUID().slice(0, 8)}`;

      let writableTeamActive = true;
      let readOnlyTeamActive = true;
      let amrOutage = false;

      const amrIdentity = new AmrIdentityClient({
        apiUrl: 'https://amr.example.test',
        internalToken: 'internal-secret-token-for-tests',
        cache,
        cacheTtlSec: 60,
        fetcher: (async (input: string | URL) => {
          if (amrOutage) {
            return new Response(JSON.stringify({ error: 'upstream_timeout' }), { status: 503 });
          }
          const url = new URL(String(input));
          const requestedWs = url.searchParams.get('workspaceId');
          const directory = [
            {
              workspaceId: personalExtId,
              workspaceName: 'Personal',
              workspaceType: 'personal',
              role: 'owner',
              lifecycleState: 'active',
            },
            ...(writableTeamActive
              ? [
                  {
                    workspaceId: writableTeamExtId,
                    workspaceName: 'Writable Squad',
                    workspaceType: 'team',
                    role: 'member',
                    lifecycleState: 'active',
                  },
                ]
              : []),
            ...(readOnlyTeamActive
              ? [
                  {
                    workspaceId: readOnlyTeamExtId,
                    workspaceName: 'Frozen Squad',
                    workspaceType: 'team',
                    role: 'owner',
                    lifecycleState: 'locked',
                  },
                ]
              : []),
          ];

          const snapshots: Record<string, Record<string, unknown>> = {
            [personalExtId]: {
              workspaceId: personalExtId,
              workspaceName: 'Personal',
              workspaceType: 'personal',
              workspaceMemberId: `mem-p-${appUserId}`,
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
            ...(writableTeamActive
              ? {
                  [writableTeamExtId]: {
                    workspaceId: writableTeamExtId,
                    workspaceName: 'Writable Squad',
                    workspaceType: 'team',
                    workspaceMemberId: `mem-tw-${appUserId}`,
                    role: 'member',
                    lifecycleState: 'active',
                    effectiveWriteAccess: 'writable',
                  },
                }
              : {}),
            ...(readOnlyTeamActive
              ? {
                  [readOnlyTeamExtId]: {
                    workspaceId: readOnlyTeamExtId,
                    workspaceName: 'Frozen Squad',
                    workspaceType: 'team',
                    workspaceMemberId: `mem-tro-${appUserId}`,
                    role: 'owner',
                    lifecycleState: 'locked',
                    effectiveWriteAccess: 'read_only',
                  },
                }
              : {}),
          };

          const selected = requestedWs ? snapshots[requestedWs] : snapshots[personalExtId];
          if (!selected) {
            return new Response(
              JSON.stringify({ error: 'workspace_not_found', code: 'WORKSPACE_NOT_FOUND' }),
              { status: 404, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              active: true,
              status: 'active',
              authUserId,
              appUserId,
              email: 'alice@example.test',
              name: 'Alice',
              image: null,
              workspace: selected,
              workspaces: directory,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      });

      const personal = await store.projectAmrUserAndWorkspace({
        oidcSub: authUserId,
        appUserId,
        email: 'alice@example.test',
        displayName: 'Alice',
        externalWorkspaceId: personalExtId,
        workspaceName: 'Personal',
        workspaceType: 'personal',
        role: 'owner',
      });

      const session = await createBrowserSession(store, {
        userId: personal.user.id,
        workspaceId: personal.workspace.id,
      });

      const fakeGateway = {
        providerId: 'test',
        mode: 'stub',
        async listMediaModels() {
          return [];
        },
        async getBillingSummary() {
          return { plan: 'pro', mediaEntitlement: 'active', unavailable: false };
        },
      } as unknown as PlatformModelGateway;

      const app = new Hono<AuthEnv>();
      const authMw = createAuthMiddleware({ config, store, cache, amrIdentity });
      app.use('/motion-api/*', authMw);
      app.route('/motion-api/account', createAccountRoutes({ config, cloudTools: [], authStore: store, gateway: fakeGateway, amrIdentity, cache }));
      app.post('/motion-api/write-probe', (c) => {
        const auth = c.get('auth')!;
        if (!isWorkspaceWritable(auth) || !hasMinRole(auth, 'editor') || !hasScope(auth, 'projects:write')) {
          return c.json({ code: 'FORBIDDEN' }, 403);
        }
        return c.json({ ok: true, workspaceId: auth.workspaceId });
      });

      const cookieHdr = { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` };
      const postHdr = { ...cookieHdr, Origin: 'https://studio.example.test', 'Content-Type': 'application/json' };

      // 1. Concurrent double-refresh discovers newly invited teams without re-login and creates ZERO duplicate member rows.
      const [sum1Res, sum2Res] = await Promise.all([
        app.request('/motion-api/account/summary?refresh=true', { headers: cookieHdr }),
        app.request('/motion-api/account/summary?refresh=true', { headers: cookieHdr }),
      ]);
      assert.equal(sum1Res.status, 200);
      assert.equal(sum2Res.status, 200);
      const sum1 = (await sum1Res.json()) as {
        activeWorkspace: { id: string; effectiveWriteAccess: string };
        workspaces: Array<{ id: string; externalWorkspaceId: string }>;
      };
      assert.deepEqual(
        sum1.workspaces.map((w) => w.externalWorkspaceId).sort(),
        [personalExtId, readOnlyTeamExtId, writableTeamExtId].sort(),
      );
      const memberRows = await handle.db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, personal.user.id));
      assert.equal(memberRows.length, 3, 'concurrent double-refresh must not create duplicate workspace_members rows');

      const writableTeam = sum1.workspaces.find((w) => w.externalWorkspaceId === writableTeamExtId)!;
      const readOnlyTeam = sum1.workspaces.find((w) => w.externalWorkspaceId === readOnlyTeamExtId)!;

      // 2. Concurrent cross-tab CAS switch race (Review #01): Tab 1 (A->B) & Tab 2 (A->C) both send expectedWorkspaceId=A.
      // Exactly ONE wins (200), the other loses with 409 WORKSPACE_SWITCH_CONFLICT and sees the winner's real workspace.
      const [race1, race2] = await Promise.all([
        app.request('/motion-api/account/workspaces/switch', {
          method: 'POST',
          headers: postHdr,
          body: JSON.stringify({ workspaceId: writableTeam.id, expectedWorkspaceId: personal.workspace.id }),
        }),
        app.request('/motion-api/account/workspaces/switch', {
          method: 'POST',
          headers: postHdr,
          body: JSON.stringify({ workspaceId: readOnlyTeam.id, expectedWorkspaceId: personal.workspace.id }),
        }),
      ]);
      const statuses = [race1.status, race2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409], 'exactly one concurrent switch wins 200 and the other gets 409');
      const winnerRes = race1.status === 200 ? race1 : race2;
      const loserRes = race1.status === 409 ? race1 : race2;
      const winnerJson = (await winnerRes.json()) as { ok: boolean; activeWorkspace: { id: string } };
      const loserJson = (await loserRes.json()) as { ok: boolean; code: string; activeWorkspace: { id: string } };
      assert.equal(winnerJson.ok, true);
      assert.equal(loserJson.ok, false);
      assert.equal(loserJson.code, 'WORKSPACE_SWITCH_CONFLICT');
      assert.equal(loserJson.activeWorkspace.id, winnerJson.activeWorkspace.id);

      // 3. Switch cleanly to Read-Only Team: reads succeed, writes fail closed (403) even for workspace owner.
      const toReadOnly =
        winnerJson.activeWorkspace.id === readOnlyTeam.id
          ? { status: 200 }
          : await app.request('/motion-api/account/workspaces/switch', {
              method: 'POST',
              headers: postHdr,
              body: JSON.stringify({
                workspaceId: readOnlyTeam.id,
                expectedWorkspaceId: winnerJson.activeWorkspace.id,
              }),
            });
      assert.equal(toReadOnly.status, 200);
      const roSummary = (await (await app.request('/motion-api/account/summary', { headers: cookieHdr })).json()) as {
        activeWorkspace: { id: string; effectiveWriteAccess: string };
      };
      assert.equal(roSummary.activeWorkspace.id, readOnlyTeam.id);
      assert.equal(roSummary.activeWorkspace.effectiveWriteAccess, 'read_only');
      const roWrite = await app.request('/motion-api/write-probe', { method: 'POST', headers: postHdr });
      assert.equal(roWrite.status, 403, 'read-only team owner must be blocked from writes');

      // 4. Switch to Writable Team: writes succeed.
      const toWritable = await app.request('/motion-api/account/workspaces/switch', {
        method: 'POST',
        headers: postHdr,
        body: JSON.stringify({ workspaceId: writableTeam.id, expectedWorkspaceId: readOnlyTeam.id }),
      });
      assert.equal(toWritable.status, 200);
      assert.equal((await app.request('/motion-api/write-probe', { method: 'POST', headers: postHdr })).status, 200);

      // 5. AMR Outage / Timeout (Review #02): fails closed with 503; writes forbidden and session stays on writableTeam (no silent fallback/transfer).
      amrOutage = true;
      cache.map.clear();
      const outageWrite = await app.request('/motion-api/write-probe', { method: 'POST', headers: postHdr });
      assert.equal(outageWrite.status, 503);
      const outageSwitch = await app.request('/motion-api/account/workspaces/switch', {
        method: 'POST',
        headers: postHdr,
        body: JSON.stringify({ workspaceId: personal.workspace.id, expectedWorkspaceId: writableTeam.id }),
      });
      assert.equal(outageSwitch.status, 503);
      amrOutage = false;

      // 6. Hot-cache member removal (Review #02 / #09): remove user from writableTeam while cache is warm.
      // First warm cache, then revoke in AMR.
      await app.request('/motion-api/account/summary', { headers: cookieHdr });
      writableTeamActive = false;

      // Trying to switch BACK into revoked team under hot cache fails closed (403) because switch always bypasses cache.
      const switchBackToRevoked = await app.request('/motion-api/account/workspaces/switch', {
        method: 'POST',
        headers: postHdr,
        body: JSON.stringify({ workspaceId: writableTeam.id, expectedWorkspaceId: writableTeam.id }),
      });
      assert.equal(switchBackToRevoked.status, 403);

      // After cache expires/clears, non-switch mutation fails closed (404, never mutates personal); safe GET auto-recovers to Personal.
      cache.map.clear();
      const revokedMutation = await app.request('/motion-api/write-probe', { method: 'POST', headers: postHdr });
      assert.equal(revokedMutation.status, 404);
      const recoveredRes = await app.request('/motion-api/account/summary?refresh=true', { headers: cookieHdr });
      assert.equal(recoveredRes.status, 200);
      const recovered = (await recoveredRes.json()) as {
        activeWorkspace: { id: string; workspaceType: string; effectiveWriteAccess: string };
      };
      assert.equal(recovered.activeWorkspace.id, personal.workspace.id);
      assert.equal(recovered.activeWorkspace.workspaceType, 'personal');
      assert.equal(recovered.activeWorkspace.effectiveWriteAccess, 'writable');
    } finally {
      await handle.close();
    }
  },
);

test(
  'E2E Matrix 2 (Motion Studio / Reviews #04 & #06): full 6-role x all-operations matrix + shared-session split on private toggle',
  { skip: !DB_URL },
  async () => {
    await runMigrations({ connectionString: DB_URL! });
    const handle = createDbHandle({ connectionString: DB_URL! });
    try {
      const storage = new InMemoryStorage();
      const files = new ProjectFilesService({ db: handle.db, storage, historyCoalesceWindowMs: 0 });
      const workspace = new WorkspaceService({ db: handle.db, storage, files });
      const history = new VersionHistoryService({ db: handle.db, storage, historyCoalesceWindowMs: 0 });
      const assetNames = new AssetNamesService({ db: handle.db, files });
      const workRounds = new WorkRoundsService(handle.db);
      const archives = new ProjectArchiveService({
        db: handle.db,
        storage,
        workspace,
        files,
        publicOrigin: 'https://studio.example.test',
      });

      let activeActor: AuthContext;
      const app = new Hono();
      app.route(
        '/',
        createProjectsRouter({
          workspace,
          files,
          history,
          assetNames,
          workRounds,
          archives,
          resolveAuth: () => activeActor,
        }),
      );

      // Seed real PG users & workspaces (Personal, Team, Other Tenant)
      const authStore = createPgAuthStore(handle.db);
      const ownerAId = `oidc-a-${randomUUID()}`;
      const adminId = `oidc-adm-${randomUUID()}`;
      const editorBId = `oidc-b-${randomUUID()}`;
      const viewerId = `oidc-v-${randomUUID()}`;
      const outsiderId = `oidc-out-${randomUUID()}`;
      const teamExt = `ext-team-${randomUUID().slice(0, 8)}`;

      const personalA = await authStore.projectAmrUserAndWorkspace({
        oidcSub: ownerAId,
        appUserId: ownerAId,
        displayName: 'Owner A',
        externalWorkspaceId: `ext-p-${randomUUID().slice(0, 8)}`,
        workspaceName: 'Personal A',
        workspaceType: 'personal',
        role: 'owner',
      });
      const teamA = await authStore.projectAmrUserAndWorkspace({
        oidcSub: ownerAId,
        appUserId: ownerAId,
        displayName: 'Owner A',
        externalWorkspaceId: teamExt,
        workspaceName: 'Team Alpha',
        workspaceType: 'team',
        role: 'owner',
      });
      const teamAdminM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: adminId,
        appUserId: adminId,
        displayName: 'Admin',
        externalWorkspaceId: teamExt,
        workspaceName: 'Team Alpha',
        workspaceType: 'team',
        role: 'admin',
      });
      const teamEditorM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: editorBId,
        appUserId: editorBId,
        displayName: 'Editor B',
        externalWorkspaceId: teamExt,
        workspaceName: 'Team Alpha',
        workspaceType: 'team',
        role: 'editor',
      });
      const teamViewerM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: viewerId,
        appUserId: viewerId,
        displayName: 'Viewer',
        externalWorkspaceId: teamExt,
        workspaceName: 'Team Alpha',
        workspaceType: 'team',
        role: 'viewer',
      });
      const outsider = await authStore.projectAmrUserAndWorkspace({
        oidcSub: outsiderId,
        appUserId: outsiderId,
        displayName: 'Outsider',
        externalWorkspaceId: `ext-out-${randomUUID().slice(0, 8)}`,
        workspaceName: 'Other Org',
        workspaceType: 'team',
        role: 'owner',
      });

      const personalOwnerA = makeActorAuth({
        workspaceId: personalA.workspace.id,
        userId: personalA.user.id,
        role: 'owner',
        workspaceType: 'personal',
      });
      const teamOwnerA = makeActorAuth({
        workspaceId: teamA.workspace.id,
        userId: teamA.user.id,
        role: 'owner',
        workspaceType: 'team',
      });
      const teamAdmin = makeActorAuth({
        workspaceId: teamA.workspace.id,
        userId: teamAdminM.user.id,
        role: 'admin',
        workspaceType: 'team',
      });
      const teamEditorB = makeActorAuth({
        workspaceId: teamA.workspace.id,
        userId: teamEditorM.user.id,
        role: 'editor',
        workspaceType: 'team',
      });
      const teamViewer = makeActorAuth({
        workspaceId: teamA.workspace.id,
        userId: teamViewerM.user.id,
        role: 'viewer',
        workspaceType: 'team',
      });
      const frozenOwnerA = makeActorAuth({
        workspaceId: teamA.workspace.id,
        userId: teamA.user.id,
        role: 'owner',
        workspaceType: 'team',
        effectiveWriteAccess: 'read_only',
      });
      const otherTenant = makeActorAuth({
        workspaceId: outsider.workspace.id,
        userId: outsider.user.id,
        role: 'owner',
        workspaceType: 'team',
      });

      const reqJson = async (actor: AuthContext, method: string, path: string, body?: unknown) => {
        activeActor = actor;
        return app.request(path, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      };

      // A. Personal workspace: defaults to private, rejects explicit visibility='team' (400), outsider gets 404.
      const pCreated = await workspace.createProject(personalOwnerA, { title: 'Personal Film' });
      const pDetail = await workspace.getProject(personalOwnerA, pCreated.projectId);
      assert.equal(pDetail.visibility, 'private');
      assert.equal((await reqJson(personalOwnerA, 'PATCH', `/motion-api/projects/${pCreated.projectId}/visibility`, { visibility: 'team' })).status, 400);
      assert.equal((await reqJson(otherTenant, 'GET', `/motion-api/projects/${pCreated.projectId}`)).status, 404);

      // B. Team workspace: Owner A creates Project X and Project Y sharing the SAME sessionId (Review #06).
      const projX = await workspace.createProject(teamOwnerA, {
        title: 'Shared Film X',
        initialFiles: [{ path: 'index.html', content: '<html>X v1</html>', mimeType: 'text/html', isText: true }],
      });
      assert.equal((await workspace.getProject(teamOwnerA, projX.projectId)).visibility, 'team');
      const projY = await workspace.createProject(teamOwnerA, {
        title: 'Shared Film Y',
        sessionId: projX.sessionId,
        initialFiles: [{ path: 'index.html', content: '<html>Y v1</html>', mimeType: 'text/html', isText: true }],
      });
      assert.equal(projY.sessionId, projX.sessionId, 'X and Y initially share one Motion session');

      // C. While X is 'team': ALL 5 team roles can list/get/read files; outsider gets 404.
      for (const actor of [teamOwnerA, teamAdmin, teamEditorB, teamViewer, frozenOwnerA]) {
        const listRes = await reqJson(actor, 'GET', '/motion-api/projects');
        assert.equal(listRes.status, 200);
        const catalog = (await listRes.json()) as { projects: Array<{ id: string }> };
        assert.ok(catalog.projects.some((p) => p.id === projX.projectId));
        assert.equal((await reqJson(actor, 'GET', `/motion-api/projects/${projX.projectId}`)).status, 200);
        const listFilesRes = await files.listFiles(actor, projX.projectId);
        assert.ok(listFilesRes.length >= 1);
      }
      assert.equal((await reqJson(otherTenant, 'GET', `/motion-api/projects/${projX.projectId}`)).status, 404);

      // C2. Teammate B CAN duplicate A's shared 'team' project into B's own copy (Design-aligned!),
      //     while Viewer & Frozen Owner are blocked from duplicating (403).
      const dupByB = await reqJson(teamEditorB, 'POST', `/motion-api/projects/${projX.projectId}/duplicate`, {
        title: 'B Remix of X',
      });
      assert.equal(dupByB.status, 201);
      const dupBBody = (await dupByB.json()) as { projectId: string };
      assert.notEqual(dupBBody.projectId, projX.projectId);
      assert.equal(
        (await reqJson(teamViewer, 'POST', `/motion-api/projects/${projX.projectId}/duplicate`, { title: 'V' })).status,
        403,
      );
      assert.equal(
        (await reqJson(frozenOwnerA, 'POST', `/motion-api/projects/${projX.projectId}/duplicate`, { title: 'F' })).status,
        403,
      );

      // D. Non-owner teammates (even Admin!), Viewer, and Frozen Owner CANNOT rename, edit files, trash, or toggle visibility on A's X (Review #04).
      for (const deniedActor of [teamAdmin, teamEditorB, teamViewer, frozenOwnerA]) {
        assert.equal(
          (await reqJson(deniedActor, 'PATCH', `/motion-api/projects/${projX.projectId}`, { title: 'Hijacked' })).status,
          403,
          `rename must be 403 for role=${deniedActor.role} write=${deniedActor.effectiveWriteAccess}`,
        );
        assert.equal(
          (await reqJson(deniedActor, 'POST', `/motion-api/projects/${projX.projectId}/trash`)).status,
          403,
          `trash must be 403 for role=${deniedActor.role} write=${deniedActor.effectiveWriteAccess}`,
        );
        assert.equal(
          (await reqJson(deniedActor, 'PATCH', `/motion-api/projects/${projX.projectId}/visibility`, { visibility: 'private' })).status,
          403,
          `visibility toggle must be 403 for role=${deniedActor.role} write=${deniedActor.effectiveWriteAccess}`,
        );
        await assert.rejects(
          files.commitChanges(deniedActor, {
            projectId: projX.projectId,
            ops: [{ op: 'upsert_text', path: 'index.html', content: '<html>hijack</html>' }],
          }),
          (err: { status?: number }) => err?.status === 403,
          `file commit must be 403 for role=${deniedActor.role} write=${deniedActor.effectiveWriteAccess}`,
        );
      }

      // E. Owner A CAN rename, edit files, and flip X to 'private' (detaching X's shared session from Y!).
      assert.equal(
        (await reqJson(teamOwnerA, 'PATCH', `/motion-api/projects/${projX.projectId}`, { title: 'Owner Film X' })).status,
        200,
      );
      await files.commitChanges(teamOwnerA, {
        projectId: projX.projectId,
        ops: [{ op: 'upsert_text', path: 'index.html', content: '<html>X v2</html>' }],
      });
      const toggleRes = await reqJson(teamOwnerA, 'PATCH', `/motion-api/projects/${projX.projectId}/visibility`, {
        visibility: 'private',
      });
      assert.equal(toggleRes.status, 200);
      const toggledX = (await toggleRes.json()) as { project: { visibility: string; sessionId: string } };
      assert.equal(toggledX.project.visibility, 'private');
      assert.notEqual(
        toggledX.project.sessionId,
        projY.sessionId,
        'turning X private must detach X from the session shared with team project Y (Review #06)',
      );

      // F. Once X is private: Admin, Editor B, and Viewer CANNOT see X in list, detail, files, getFile, or hasFile (404/false), while Y stays visible.
      for (const teammate of [teamAdmin, teamEditorB, teamViewer]) {
        const listRes = await reqJson(teammate, 'GET', '/motion-api/projects');
        const catalog = (await listRes.json()) as { projects: Array<{ id: string }> };
        assert.equal(catalog.projects.some((p) => p.id === projX.projectId), false);
        assert.equal(catalog.projects.some((p) => p.id === projY.projectId), true);
        assert.equal((await reqJson(teammate, 'GET', `/motion-api/projects/${projX.projectId}`)).status, 404);
        assert.equal(
          (await reqJson(teammate, 'POST', `/motion-api/projects/${projX.projectId}/duplicate`, { title: 'Steal' })).status,
          teammate.role === 'viewer' ? 403 : 404,
        );
        await assert.rejects(
          files.listFiles(teammate, projX.projectId),
          (err: { status?: number }) => err?.status === 404,
        );
        // Review P0: direct getFile & hasFile must also reject private projects!
        await assert.rejects(
          files.getFile(teammate, projX.projectId, 'index.html'),
          (err: { status?: number }) => err?.status === 404,
        );
        assert.equal(await files.hasFile(teammate, projX.projectId, 'index.html'), false);
      }
      // Owner A can still read X via getFile & hasFile.
      assert.equal(await files.hasFile(teamOwnerA, projX.projectId, 'index.html'), true);
      assert.equal((await files.getFile(teamOwnerA, projX.projectId, 'index.html'))?.path, 'index.html');

      // G. Review P1 (session visibility & project-to-session attach guard): single-project session
      //    flipped to private must 404 on getSession / openSession / renameSession / appendMessage
      //    AND reject both createProject(..., { sessionId }) and cloneTemplateToProject(..., { sessionId })
      //    (403 on teammate's team session, 404 on private session).
      const catalogService = new CatalogService({ db: handle.db, storage });
      const tplId = `tpl-iso-${randomUUID().slice(0, 8)}`;
      const tplHtml = '<html><body>template</body></html>';
      const tplSha = createHash('sha256').update(tplHtml).digest('hex');
      await handle.db.insert(catalogTemplates).values(
        asInsert(catalogTemplates, {
          id: tplId,
          kind: 'builtin',
          catalogVersion: '1',
          sortOrder: 1,
          hasHtmlProject: true,
          metadata: { id: tplId, title: 'Isolation Template', editable: true },
        }),
      );
      await handle.db.insert(catalogTemplateFiles).values(
        asInsert(catalogTemplateFiles, {
          templateId: tplId,
          path: 'index.html',
          sha256: tplSha,
          sizeBytes: Buffer.byteLength(tplHtml),
          mimeType: 'text/html; charset=utf-8',
          isProjectFile: true,
          isAvailable: true,
        }),
      );

      const soloProj = await workspace.createProject(
        { ...teamOwnerA, amrWorkspaceMemberId: 'mbr-owner-a' },
        { title: 'Solo Session Film' },
      );
      const ownerMemberRow = await handle.pool.query<{ owner_member_id: string | null }>(
        `SELECT owner_member_id FROM projects WHERE id = $1`,
        [soloProj.projectId],
      );
      assert.equal(ownerMemberRow.rows[0]?.owner_member_id, 'mbr-owner-a');
      await workspace.appendMessage(teamOwnerA, soloProj.sessionId, { role: 'user', content: 'Owner prompt' });
      const bReadsTeamSession = await workspace.getSession(teamEditorB, soloProj.sessionId);
      assert.equal(bReadsTeamSession.messages.length, 1);
      await assert.rejects(
        workspace.createProject(teamEditorB, { title: 'Hijack Attach', sessionId: soloProj.sessionId }),
        (err: { status?: number }) => err?.status === 403,
      );
      await assert.rejects(
        catalogService.cloneTemplateToProject(teamEditorB, {
          templateId: tplId,
          sessionId: soloProj.sessionId,
        }),
        (err: { status?: number }) => err?.status === 403,
      );
      await assert.rejects(
        workspace.renameSession(teamEditorB, soloProj.sessionId, 'Hijacked Session'),
        (err: { status?: number }) => err?.status === 403,
      );
      await assert.rejects(
        workspace.appendMessage(teamEditorB, soloProj.sessionId, { role: 'user', content: 'Teammate hijack' }),
        (err: { status?: number }) => err?.status === 403,
      );
      await workspace.updateProjectVisibility(teamOwnerA, soloProj.projectId, 'private');
      for (const teammate of [teamAdmin, teamEditorB, teamViewer]) {
        await assert.rejects(
          workspace.getSession(teammate, soloProj.sessionId),
          (err: { status?: number }) => err?.status === 404,
        );
        await assert.rejects(
          workspace.openSession(teammate, soloProj.sessionId),
          (err: { status?: number }) => err?.status === 404,
        );
        await assert.rejects(
          workspace.renameSession(teammate, soloProj.sessionId, 'Steal'),
          (err: { status?: number }) => err?.status === 404,
        );
        await assert.rejects(
          workspace.appendMessage(teammate, soloProj.sessionId, { role: 'user', content: 'Steal' }),
          (err: { status?: number }) => err?.status === 404,
        );
      }
      // Teammate B cannot attach a new project or template clone to A's now-private session to leak A's messages (404)!
      await assert.rejects(
        workspace.createProject(teamEditorB, { title: 'Bypass Private Session', sessionId: soloProj.sessionId }),
        (err: { status?: number }) => err?.status === 404,
      );
      await assert.rejects(
        catalogService.cloneTemplateToProject(teamEditorB, {
          templateId: tplId,
          sessionId: soloProj.sessionId,
        }),
        (err: { status?: number }) => err?.status === 404,
      );
      // Owner A keeps full read/write access to their own private session (and can still attach a sibling project).
      assert.equal((await workspace.getSession(teamOwnerA, soloProj.sessionId)).messages.length, 1);
      // Frozen Owner A can still READ their private X, but still CANNOT write or toggle it back!
      assert.equal((await reqJson(frozenOwnerA, 'GET', `/motion-api/projects/${projX.projectId}`)).status, 200);
      assert.equal(
        (await reqJson(frozenOwnerA, 'PATCH', `/motion-api/projects/${projX.projectId}/visibility`, { visibility: 'team' })).status,
        403,
      );
    } finally {
      await handle.close();
    }
  },
);

test(
  'E2E Matrix 3 (Asset Library + CAS 秒传 + Zero-Copy Import / Reviews #04 & #06): full 6-role matrix + private blob dedup/reuse prevention',
  { skip: !DB_URL },
  async () => {
    await runMigrations({ connectionString: DB_URL! });
    const handle = createDbHandle({ connectionString: DB_URL! });
    try {
      const storage = new InMemoryStorage();
      const files = new ProjectFilesService({ db: handle.db, storage, historyCoalesceWindowMs: 0 });
      const workspace = new WorkspaceService({ db: handle.db, storage, files });
      const assetService = new AssetLibraryService({
        db: handle.db,
        storage,
        queues: {
          enqueueMediaIngest: (async () => ({}) as never),
        },
      });
      const importStore = createPgImportAssetsStore(handle.db, { storage, library: null });

      let activeActor: AuthContext;
      const app = new Hono();
      app.route('/motion-api/assets', createAssetRoutes({ assetService, getAuth: () => activeActor }));

      const authStore = createPgAuthStore(handle.db);
      const ownerAId = `oidc-aa-${randomUUID()}`;
      const adminId = `oidc-aadm-${randomUUID()}`;
      const editorBId = `oidc-ab-${randomUUID()}`;
      const viewerId = `oidc-av-${randomUUID()}`;
      const teamExt = `ext-ateam-${randomUUID().slice(0, 8)}`;

      const teamA = await authStore.projectAmrUserAndWorkspace({
        oidcSub: ownerAId,
        appUserId: ownerAId,
        displayName: 'Owner A',
        externalWorkspaceId: teamExt,
        workspaceName: 'Asset Team',
        workspaceType: 'team',
        role: 'owner',
      });
      const teamAdminM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: adminId,
        appUserId: adminId,
        displayName: 'Admin',
        externalWorkspaceId: teamExt,
        workspaceName: 'Asset Team',
        workspaceType: 'team',
        role: 'admin',
      });
      const teamEditorM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: editorBId,
        appUserId: editorBId,
        displayName: 'Editor B',
        externalWorkspaceId: teamExt,
        workspaceName: 'Asset Team',
        workspaceType: 'team',
        role: 'editor',
      });
      const teamViewerM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: viewerId,
        appUserId: viewerId,
        displayName: 'Viewer',
        externalWorkspaceId: teamExt,
        workspaceName: 'Asset Team',
        workspaceType: 'team',
        role: 'viewer',
      });

      const teamOwnerA = makeActorAuth({ workspaceId: teamA.workspace.id, userId: teamA.user.id, role: 'owner', workspaceType: 'team' });
      const teamAdmin = makeActorAuth({ workspaceId: teamA.workspace.id, userId: teamAdminM.user.id, role: 'admin', workspaceType: 'team' });
      const teamEditorB = makeActorAuth({ workspaceId: teamA.workspace.id, userId: teamEditorM.user.id, role: 'editor', workspaceType: 'team' });
      const teamViewer = makeActorAuth({ workspaceId: teamA.workspace.id, userId: teamViewerM.user.id, role: 'viewer', workspaceType: 'team' });
      const frozenOwnerA = makeActorAuth({
        workspaceId: teamA.workspace.id,
        userId: teamA.user.id,
        role: 'owner',
        workspaceType: 'team',
        effectiveWriteAccess: 'read_only',
      });

      // Seed two Motion projects: one owned by A, one owned by B.
      const projA = await workspace.createProject(teamOwnerA, { title: 'Project A' });
      const projB = await workspace.createProject(teamEditorB, { title: 'Project B' });

      // Seed Owner A's library asset X with real blob in S3 + PG workspace_blobs + assets + asset_versions.
      const payload = Buffer.from('secret-design-asset-bytes-v1');
      const sha256 = createHash('sha256').update(payload).digest('hex');
      const assetId = randomUUID();
      const versionId = randomUUID();
      await storage.putObject(workspaceBlobKey(teamA.workspace.id, sha256), payload, 'image/png');
      await handle.db.insert(workspaceBlobs).values(
        asInsert(workspaceBlobs, {
          workspaceId: teamA.workspace.id,
          sha256,
          s3Key: workspaceBlobKey(teamA.workspace.id, sha256),
          sizeBytes: payload.byteLength,
          mimeType: 'image/png',
          refCount: 1,
          gcState: 'active',
        }),
      );
      await handle.db.insert(assets).values(
        asInsert(assets, {
          id: assetId,
          workspaceId: teamA.workspace.id,
          ownerUserId: teamOwnerA.userId,
          visibility: 'team',
          modality: 'image',
          name: 'Hero Key Visual',
          currentVersionId: versionId,
        }),
      );
      await handle.db.insert(assetVersions).values(
        asInsert(assetVersions, {
          id: versionId,
          assetId,
          workspaceId: teamA.workspace.id,
          source: 'upload',
          filename: 'hero.png',
          mimeType: 'image/png',
          sizeBytes: payload.byteLength,
          sha256,
        }),
      );

      const reqJson = async (actor: AuthContext, method: string, path: string, body?: unknown) => {
        activeActor = actor;
        return app.request(path, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      };

      // 1. While asset X is 'team': ALL 5 roles can list, get, and download X's file.
      for (const actor of [teamOwnerA, teamAdmin, teamEditorB, teamViewer, frozenOwnerA]) {
        const listRes = await reqJson(actor, 'GET', '/motion-api/assets?visibility=team');
        assert.equal(listRes.status, 200);
        const listed = (await listRes.json()) as { assets: Array<{ id: string }> };
        assert.ok(listed.assets.some((a) => a.id === assetId));
        assert.equal((await reqJson(actor, 'GET', `/motion-api/assets/${assetId}`)).status, 200);
        assert.equal((await reqJson(actor, 'GET', `/motion-api/assets/${assetId}/versions/${versionId}/file`)).status, 200);
      }

      // 2. Non-owners (Admin, Editor B), Viewer, and Frozen Owner CANNOT rename, change visibility, delete, or upload a new version to A's asset X.
      for (const denied of [teamAdmin, teamEditorB, teamViewer, frozenOwnerA]) {
        assert.equal((await reqJson(denied, 'PATCH', `/motion-api/assets/${assetId}`, { name: 'Stolen' })).status, 403);
        assert.equal((await reqJson(denied, 'PATCH', `/motion-api/assets/${assetId}/visibility`, { visibility: 'private' })).status, 403);
        assert.equal((await reqJson(denied, 'DELETE', `/motion-api/assets/${assetId}`)).status, 403);
        assert.equal((await reqJson(denied, 'DELETE', `/motion-api/assets/${assetId}/versions/${versionId}`)).status, 403);
        assert.equal(
          (
            await reqJson(denied, 'POST', '/motion-api/assets/uploads/tickets', {
              purpose: 'library_asset',
              filename: 'v2.png',
              mimeType: 'image/png',
              sizeBytes: 128,
              targetAssetId: assetId,
            })
          ).status,
          403,
        );
      }

      // 3. Cross-project zero-copy reuse while X is 'team':
      //    - B importing shared X into A's project fails 403 (target unwritable!);
      //    - B importing shared X into B's own project succeeds!
      await assert.rejects(
        importStore.commitLibraryAssetZeroCopy({
          workspaceId: teamA.workspace.id,
          projectId: projA.projectId,
          assetId,
          versionId,
          requestId: `req-b-to-a-${randomUUID()}`,
          auth: teamEditorB,
        }),
        (err: { status?: number }) => err?.status === 403,
      );
      const copiedIntoB = await importStore.commitLibraryAssetZeroCopy({
        workspaceId: teamA.workspace.id,
        projectId: projB.projectId,
        assetId,
        versionId,
        requestId: `req-b-to-b-${randomUUID()}`,
        auth: teamEditorB,
      });
      assert.ok(copiedIntoB.path.includes(assetId));

      // 4. Owner A flips asset X to 'private' (also remove B's copied file from projB so only A's private asset holds sha256).
      await files.commitChanges(teamEditorB, {
        projectId: projB.projectId,
        ops: [{ op: 'delete', path: copiedIntoB.path }],
      });
      const privateRes = await reqJson(teamOwnerA, 'PATCH', `/motion-api/assets/${assetId}/visibility`, {
        visibility: 'private',
      });
      assert.equal(privateRes.status, 200);

      // 5. Security Torture Test (Review #06): B & Admin holding X's assetId, versionId, sha256, sizeBytes
      //    CANNOT list, get, download, zero-copy reuse, OR CAS instant-commit ("秒传") A's private blob!
      for (const teammate of [teamAdmin, teamEditorB, teamViewer]) {
        const listRes = await reqJson(teammate, 'GET', '/motion-api/assets');
        const listed = (await listRes.json()) as { assets: Array<{ id: string }> };
        assert.equal(listed.assets.some((a) => a.id === assetId), false);
        assert.equal((await reqJson(teammate, 'GET', `/motion-api/assets/${assetId}`)).status, 404);
        assert.equal((await reqJson(teammate, 'GET', `/motion-api/assets/${assetId}/versions/${versionId}/file`)).status, 404);
      }

      // CAS Instant-Commit ("秒传") attempt by B with exact sha256 + sizeBytes into B's own project B:
      const instantAttemptRes = await reqJson(teamEditorB, 'POST', '/motion-api/assets/uploads/tickets', {
        purpose: 'project_asset',
        filename: 'stolen.png',
        mimeType: 'image/png',
        sizeBytes: payload.byteLength,
        expectedSha256: sha256,
        allowInstantCommit: true,
        targetProjectId: projB.projectId,
        targetPath: 'assets/stolen.png',
      });
      assert.equal(instantAttemptRes.status, 201);
      const instantTicket = (await instantAttemptRes.json()) as { instantCommitted?: boolean };
      assert.notEqual(
        instantTicket.instantCommitted,
        true,
        'teammate B must NOT be allowed to CAS instant-commit A private blob into project B',
      );
      const bFiles = await files.listFiles(teamEditorB, projB.projectId);
      assert.equal(bFiles.some((f) => f.path === 'assets/stolen.png'), false, 'project B must NOT gain a new file/version');

      // Zero-copy library import of A's private asset X into B's own project B -> 404!
      await assert.rejects(
        importStore.commitLibraryAssetZeroCopy({
          workspaceId: teamA.workspace.id,
          projectId: projB.projectId,
          assetId,
          versionId,
          requestId: `req-b-priv-${randomUUID()}`,
          auth: teamEditorB,
        }),
        (err: { status?: number }) => err?.status === 404,
      );

      // 6. Review P1 (fail-closed asset version reads via CloudLibraryBridge & missing userId):
      //    - Missing userId on a team workspace must fail closed (404 / null).
      //    - Teammate B cannot read A's private asset via CloudLibraryBridge.versionFile or resolveAsset.
      await assert.rejects(
        assetService.getAssetVersionMetadata(
          { workspaceId: teamA.workspace.id, userId: '' },
          { assetId, versionId },
        ),
        (err: { status?: number }) => err?.status === 404,
      );
      const bridge = createCloudLibraryBridge(() => assetService, 'oidc');
      assert.equal(await bridge.versionFile(teamA.workspace.id, assetId, versionId), null);
      assert.equal(await bridge.versionFile(teamA.workspace.id, assetId, versionId, teamEditorB.userId), null);
      assert.equal(await bridge.resolveAsset(teamA.workspace.id, { assetId, versionId }), null);
      assert.equal(await bridge.resolveAsset(teamA.workspace.id, { assetId, versionId }, teamEditorB.userId), null);
      const ownerResolved = await bridge.resolveAsset(teamA.workspace.id, { assetId, versionId }, teamOwnerA.userId);
      assert.equal(ownerResolved?.asset.id, assetId);

      // 7. Review P1 (legacy ownerless team asset gating): non-admin editor cannot mutate an ownerless team asset (403),
      //    while workspace admin can manage it.
      const legacyAssetId = randomUUID();
      const legacyVersionId = randomUUID();
      await handle.db.insert(assets).values(
        asInsert(assets, {
          id: legacyAssetId,
          workspaceId: teamA.workspace.id,
          ownerUserId: null,
          visibility: 'team',
          modality: 'image',
          name: 'Legacy Ownerless Asset',
          currentVersionId: legacyVersionId,
        }),
      );
      await handle.db.insert(assetVersions).values(
        asInsert(assetVersions, {
          id: legacyVersionId,
          assetId: legacyAssetId,
          workspaceId: teamA.workspace.id,
          source: 'upload',
          filename: 'legacy.png',
          mimeType: 'image/png',
          sizeBytes: payload.byteLength,
          sha256,
        }),
      );
      assert.equal((await reqJson(teamEditorB, 'PATCH', `/motion-api/assets/${legacyAssetId}`, { name: 'Hijack' })).status, 403);
      assert.equal((await reqJson(teamAdmin, 'PATCH', `/motion-api/assets/${legacyAssetId}`, { name: 'Admin Managed' })).status, 200);
    } finally {
      await handle.close();
    }
  },
);

test(
  'E2E Matrix 4 (Game Studio + SuperAgent Chats / Reviews #04-#05-#10): full role matrix, legacy private default, collision rollback & per-user chat isolation',
  { skip: !DB_URL },
  async () => {
    await runMigrations({ connectionString: DB_URL! });
    const handle = createDbHandle({ connectionString: DB_URL! });
    try {
      const authStore = createPgAuthStore(handle.db);
      const ownerAId = `oidc-ga-${randomUUID()}`;
      const adminId = `oidc-gadm-${randomUUID()}`;
      const editorBId = `oidc-gb-${randomUUID()}`;
      const teamExt = `ext-gteam-${randomUUID().slice(0, 8)}`;

      const personalA = await authStore.projectAmrUserAndWorkspace({
        oidcSub: ownerAId,
        appUserId: ownerAId,
        displayName: 'Game A',
        externalWorkspaceId: `ext-gp-${randomUUID().slice(0, 8)}`,
        workspaceName: 'Personal Game',
        workspaceType: 'personal',
        role: 'owner',
      });
      const teamA = await authStore.projectAmrUserAndWorkspace({
        oidcSub: ownerAId,
        appUserId: ownerAId,
        displayName: 'Game A',
        externalWorkspaceId: teamExt,
        workspaceName: 'Game Team',
        workspaceType: 'team',
        role: 'owner',
      });
      const teamAdminM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: adminId,
        appUserId: adminId,
        displayName: 'Game Admin',
        externalWorkspaceId: teamExt,
        workspaceName: 'Game Team',
        workspaceType: 'team',
        role: 'admin',
      });
      const teamEditorM = await authStore.projectAmrUserAndWorkspace({
        oidcSub: editorBId,
        appUserId: editorBId,
        displayName: 'Game B',
        externalWorkspaceId: teamExt,
        workspaceName: 'Game Team',
        workspaceType: 'team',
        role: 'editor',
      });

      const gameStores = createPgGameStores(handle.db);
      const storePersonalA = gameStores.forOwner({ workspaceId: personalA.workspace.id, userId: teamA.user.id });
      const storeTeamA = gameStores.forOwner({ workspaceId: teamA.workspace.id, userId: teamA.user.id });
      const storeTeamAdmin = gameStores.forOwner({ workspaceId: teamA.workspace.id, userId: teamAdminM.user.id });
      const storeTeamB = gameStores.forOwner({ workspaceId: teamA.workspace.id, userId: teamEditorM.user.id });

      // 1. Personal game stays private and rejects explicit team visibility (400).
      const pGameId = randomUUID();
      await storePersonalA.place({ id: pGameId, title: 'Solo Arcade' }, '/unused');
      await assert.rejects(
        gameStores.updateVisibility!(personalA.workspace.id, teamA.user.id, pGameId, 'team', {
          workspaceType: 'personal',
        }),
        (err: { status?: number }) => err?.status === 400,
      );

      // 2. Team game created by A defaults to 'team'; Admin & Editor B can list/read/verify Shelf receipt,
      //    but CANNOT save, remove, or toggle visibility.
      const teamGameId = randomUUID();
      const rk = 'f'.repeat(64);
      const intent = { fingerprint: 'e2e-game-fp', gameId: teamGameId, shelfRequestId: 'sh-req-1' };
      await storeTeamA.installIntent(rk, intent);
      await storeTeamA.complete(
        rk,
        { ...intent, attemptId: 'att-1', result: { game: { id: teamGameId } } },
        { id: teamGameId, title: 'Team Arena', shelfRemixReceiptKey: rk },
        '/unused',
      );

      for (const teammateStore of [storeTeamAdmin, storeTeamB]) {
        assert.ok((await teammateStore.ids()).includes(teamGameId));
        const g = await teammateStore.read(teamGameId);
        assert.equal(g?.title, 'Team Arena');
        assert.equal((await teammateStore.readIntent(rk))?.shelfRequestId, 'sh-req-1');
        assert.equal((await teammateStore.readCompletion(rk))?.attemptId, 'att-1');
        await assert.rejects(teammateStore.save({ ...g!, title: 'Overwrite' }, g!), { code: 'FORBIDDEN' });
        await assert.rejects(teammateStore.remove(teamGameId), { code: 'FORBIDDEN' });
      }
      assert.equal(
        await gameStores.updateVisibility!(teamA.workspace.id, teamAdminM.user.id, teamGameId, 'private', {
          workspaceType: 'team',
          canManageOthers: false,
        }),
        null,
      );

      // 3. Concurrent teammate create colliding on teamGameId rolls back receipt (Review #05).
      const collideKey = '9'.repeat(64);
      const collideIntent = { fingerprint: 'collide', gameId: teamGameId, shelfRequestId: 'sh-collide' };
      await storeTeamB.installIntent(collideKey, collideIntent);
      await assert.rejects(
        storeTeamB.complete(
          collideKey,
          { ...collideIntent, attemptId: 'att-c', result: { game: { id: teamGameId } } },
          { id: teamGameId, title: 'Duplicate Arena' },
          '/unused',
        ),
        { code: GAME_RECEIPT_CONFLICT },
      );
      assert.equal(await storeTeamB.readCompletion(collideKey), undefined);

      // 3b. Review P2: True concurrent race — two teammates racing `complete()` on the same fresh gameId
      //     must serialize via advisory xact lock + partial unique index so exactly ONE wins and ONE gets GAME_RECEIPT_CONFLICT.
      const raceGameId = randomUUID();
      const raceKeyA = 'a'.repeat(64);
      const raceKeyB = 'b'.repeat(64);
      const raceIntentA = { fingerprint: 'race-a', gameId: raceGameId, shelfRequestId: 'sh-race-a' };
      const raceIntentB = { fingerprint: 'race-b', gameId: raceGameId, shelfRequestId: 'sh-race-b' };
      await Promise.all([
        storeTeamA.installIntent(raceKeyA, raceIntentA),
        storeTeamB.installIntent(raceKeyB, raceIntentB),
      ]);
      const raceOutcomes = await Promise.allSettled([
        storeTeamA.complete(
          raceKeyA,
          { ...raceIntentA, attemptId: 'att-ra', result: { game: { id: raceGameId } } },
          { id: raceGameId, title: 'Race A' },
          '/unused',
        ),
        storeTeamB.complete(
          raceKeyB,
          { ...raceIntentB, attemptId: 'att-rb', result: { game: { id: raceGameId } } },
          { id: raceGameId, title: 'Race B' },
          '/unused',
        ),
      ]);
      const fulfilled = raceOutcomes.filter((r) => r.status === 'fulfilled');
      const rejected = raceOutcomes.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      assert.equal(fulfilled.length, 1, 'exactly one concurrent teammate completion must succeed');
      assert.equal(rejected.length, 1, 'the losing concurrent teammate completion must fail');
      assert.equal((rejected[0].reason as { code?: string })?.code, GAME_RECEIPT_CONFLICT);
      const teamRowsForRace = await handle.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM games WHERE workspace_id = $1 AND game_id = $2 AND visibility = 'team'`,
        [teamA.workspace.id, raceGameId],
      );
      assert.equal(Number(teamRowsForRace.rows[0].count), 1);

      // 4. Legacy / old-pod raw insert without visibility column stays 'private' (Review #10).
      const legacyId = randomUUID();
      await handle.pool.query(
        `INSERT INTO games(workspace_id, user_id, game_id, data) VALUES($1, $2, $3, $4::jsonb)`,
        [teamA.workspace.id, teamA.user.id, legacyId, JSON.stringify({ id: legacyId, title: 'Legacy Secret' })],
      );
      assert.equal(await storeTeamB.read(legacyId), null);
      assert.equal(await storeTeamAdmin.read(legacyId), null);
      assert.equal((await storeTeamA.read(legacyId))?.title, 'Legacy Secret');

      // 5. Owner A optimistic save conflict check + toggle to private hides game & receipts from all teammates.
      const g1 = (await storeTeamA.read(teamGameId))!;
      const g2 = (await storeTeamA.read(teamGameId))!;
      await storeTeamA.save({ ...g1, title: 'Team Arena v2' }, g1);
      await assert.rejects(storeTeamA.save({ ...g2, title: 'Stale' }, g2), { code: GAME_SAVE_CONFLICT });

      const priv = await gameStores.updateVisibility!(teamA.workspace.id, teamA.user.id, teamGameId, 'private', {
        workspaceType: 'team',
        canManageOthers: false,
      });
      assert.equal(priv?.visibility, 'private');
      for (const teammateStore of [storeTeamAdmin, storeTeamB]) {
        assert.equal(await teammateStore.read(teamGameId), null);
        assert.equal(await teammateStore.readIntent(rk), undefined);
        assert.equal(await teammateStore.readCompletion(rk), undefined);
      }

      // 6. SuperAgent conversations (`agent_chats`): strictly isolated BOTH across workspaces AND across teammates!
      const chatStores = createPgConversationStores(handle.db);
      const chatPersonalA = chatStores.forOwner({ workspaceId: personalA.workspace.id, userId: teamA.user.id }).chats;
      const chatTeamA = chatStores.forOwner({ workspaceId: teamA.workspace.id, userId: teamA.user.id }).chats;
      const chatTeamAdmin = chatStores.forOwner({ workspaceId: teamA.workspace.id, userId: teamAdminM.user.id }).chats;
      const chatTeamB = chatStores.forOwner({ workspaceId: teamA.workspace.id, userId: teamEditorM.user.id }).chats;

      const pChatId = `chat-p-${randomUUID()}`;
      const tChatId = `chat-t-${randomUUID()}`;
      await chatPersonalA.save(
        {
          id: pChatId,
          title: 'Personal Prompt',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [{ id: 'm1', role: 'user', content: 'Personal secret', createdAt: Date.now() }],
        },
        { version: null, turn: false },
      );
      await chatTeamA.save(
        {
          id: tChatId,
          title: 'Team Prompt by A',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [{ id: 'm2', role: 'user', content: 'A private stream', createdAt: Date.now() }],
        },
        { version: null, turn: false },
      );

      // Workspace switch isolates A's own chats:
      assert.equal(await chatTeamA.read(pChatId), null);
      assert.equal(await chatPersonalA.read(tChatId), null);
      assert.equal((await chatTeamA.read(tChatId))?.chat.title, 'Team Prompt by A');

      // Teammates (Admin & Editor B) in the SAME team workspace CANNOT see or read A's chat:
      assert.equal(await chatTeamAdmin.read(tChatId), null);
      assert.equal(await chatTeamB.read(tChatId), null);
      assert.deepEqual(await chatTeamAdmin.list(), []);
      assert.deepEqual(await chatTeamB.list(), []);
    } finally {
      await handle.close();
    }
  },
);
